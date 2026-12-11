// Beat the Bot: pure game logic (no network, no node APIs), shared by the server and the browser.
// Every hour the newest committed batch becomes a round. Players predict, for up to 5 of its tokens, whether each one
// loses 70%+ (C = crash) or not (S = survive), and sign their picks with their wallet. SolBuddy's own pick is its
// committed verdict: high-risk means crash.
// Fairness: a player who picks later has seen more price action than SolBuddy had. So each entry is graded on the 24
// hours that start at the first full hour after it was signed (its "start"), and SolBuddy's pick is graded on that
// same window for that player. Nobody is graded on a price move they could already see.
import { gradeCall, type Batch, type Call, type Ohlcv, type Outcome } from "./calls-core.ts";
import { LAUNCH_SURVIVE_MIN } from "./scoring.ts";

export const ROUND_SIZE = 5;
/** A round needs at least this many eligible tokens, otherwise that hour has no round. */
export const MIN_ROUND_SIZE = 3;
export const MAX_TRENDING_IN_ROUND = 2;
export const TRADABLE_MIN_LIQUIDITY = 5_000;
/** Picks for a round are accepted for this long after its calls were made. */
export const PICK_WINDOW_HOURS = 2;
/** Leaderboard ranks only players with at least this many graded rounds (one lucky round, or many wallets, is not skill). */
export const MIN_RANKED_ROUNDS = 3;

export type Guess = "C" | "S";
/** v2 entries sign their grading start; v1 entries (first rounds) did not and start at the next hour after `at`. */
export type Entry = { wallet: string; picks: Record<string, Guess>; sig: string; at: number; start?: number; v?: 1 | 2 };

/** The first full UTC hour strictly after t (unix seconds). */
export const nextHour = (t: number) => Math.floor(t / 3600) * 3600 + 3600;
export const entryStart = (e: Pick<Entry, "at" | "start">) => e.start ?? nextHour(e.at);
/** "2026-12-10T20:00Z" */
export const hourLabel = (t: number) => `${new Date(t * 1000).toISOString().slice(0, 13)}:00Z`;

/** FNV-1a, so the round's tokens are a fixed, reproducible choice that nobody (us included) picks by hand. */
function rank(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * The tokens of a round: up to 2 established (trending) tokens, the rest new tokens that can actually trade (a pool
 * with at least $5K liquidity). Never anything else: with fewer than 3 such tokens the hour has no round ([]).
 * Uses only fields the batch hash covers from batch text v3 on (mint, source, liquidity), so the chain proves the set.
 */
export function roundCalls(batch: Pick<Batch, "id" | "calls"> & { at?: number }): Call[] {
  const ordered = [...batch.calls].sort((a, b) => rank(batch.id + a.mint) - rank(batch.id + b.mint) || (a.mint < b.mint ? -1 : 1));
  // From 05:00 UTC on 11 Dec 2026, one token per ticker (three different "$MOONCAT"s in a round is confusing).
  // Earlier rounds keep their original tokens, so their signed picks still match.
  const at = batch.at ?? 0;
  const dedupe = at >= SYMBOL_DEDUPE_FROM;
  // From 07:00 UTC the ticker is compared the way it looks on screen (spaces, invisible and full-width characters
  // don't make a new ticker), and an unknown symbol never counts as a duplicate. Rounds from 05:00-06:59 keep the
  // first rule so their token sets don't change.
  const v2 = at >= SYMBOL_KEY_V2_FROM;
  const symbols = new Set<string>();
  const pick = (list: Call[], max: number) => {
    const out: Call[] = [];
    for (const c of list) {
      if (out.length >= max) break;
      const sym = v2 ? tickerKey(c.symbol) : c.symbol.replace(/^\$/, "").toLowerCase();
      if (dedupe && sym && symbols.has(sym)) continue;
      if (sym) symbols.add(sym);
      out.push(c);
    }
    return out;
  };
  const trending = pick(ordered.filter((c) => c.source === "trending"), MAX_TRENDING_IN_ROUND);
  const fresh = pick(ordered.filter((c) => c.source !== "trending" && (c.liquidityUsd ?? 0) >= TRADABLE_MIN_LIQUIDITY), ROUND_SIZE - trending.length);
  const out = [...trending, ...fresh];
  return out.length >= MIN_ROUND_SIZE ? out : [];
}

const SYMBOL_DEDUPE_FROM = Date.parse("2026-12-11T05:00:00Z") / 1000;
const SYMBOL_KEY_V2_FROM = Date.parse("2026-12-11T07:00:00Z") / 1000;

/** A ticker as people read it: NFKC (full-width -> normal), no whitespace or invisible characters, no leading $, lower case.
 *  Empty for an unknown symbol ("?"), which must never make two different tokens count as one. */
export function tickerKey(symbol: string): string {
  const k = (symbol ?? "")
    .normalize("NFKC")
    .replace(/[\s\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, "")
    .replace(/^\$+/, "")
    .toLowerCase();
  return /^\?*$/.test(k) ? "" : k;
}

/** The exact text a player signs. v2 includes the hour grading starts from, so the server can't move it later. */
export function pickMessage(round: string, wallet: string, mints: string[], picks: Record<string, Guess>, start?: number): string {
  if (start == null) {
    return [
      "SolBuddy Beat the Bot v1",
      `round=${round}`,
      `wallet=${wallet}`,
      ...mints.map((m) => `${m}:${picks[m]}`),
      "C = loses 70% or more within 24h, S = does not.",
    ].join("\n");
  }
  return [
    "SolBuddy Beat the Bot v2",
    `round=${round}`,
    `wallet=${wallet}`,
    `graded_from=${hourLabel(start)}`,
    ...mints.map((m) => `${m}:${picks[m]}`),
    "C = loses 70% or more in the 24h from graded_from, S = does not.",
  ].join("\n");
}

/** Start hours a submission at server time `now` may sign: the next full hour, or the one after (client clock ahead). */
export const validStart = (start: number, now: number) => start === nextHour(now) || start === nextHour(now) + 3600;

/** The bot's guess. Brand-new tokens called from batch v4 on carry a launch score: the bot says "survive" only for a
 *  strong launch. Older calls (no launch score) keep the original rule, so past rounds grade the same. */
export const botPick = (c: Pick<Call, "verdict" | "launch">): Guess =>
  c.launch != null ? (c.launch >= LAUNCH_SURVIVE_MIN ? "S" : "C") : c.verdict === "high-risk" ? "C" : "S";

export type RoundScore = { correct: number; counted: number; pending: number; voided: number };

/** Grade picks against outcomes. Tokens nobody traded (or with no data) are void for everyone. */
export function scorePicks(mints: string[], picks: Record<string, Guess>, outcomes: Map<string, Outcome | null | undefined>): RoundScore {
  const s: RoundScore = { correct: 0, counted: 0, pending: 0, voided: 0 };
  for (const m of mints) {
    const o = outcomes.get(m);
    if (!o) s.pending++;
    else if (o.result !== "crashed" && o.result !== "survived") s.voided++;
    else {
      s.counted++;
      if ((o.result === "crashed") === (picks[m] === "C")) s.correct++;
    }
  }
  return s;
}

/**
 * Text committed on Solana once a round closes: every entry, sorted by wallet in byte order.
 * v2: "solbuddy-picks-v2", round id, then "wallet|start|mint:G,mint:G,…|signature" (start = unix seconds of the hour
 * grading starts). v1 (first rounds) had no start field.
 */
export function canonicalRound(round: string, entries: Entry[], v: 1 | 2 = 2): string {
  const rows = [...entries]
    .sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0))
    .map((e) => {
      const picks = Object.keys(e.picks).sort().map((m) => `${m}:${e.picks[m]}`).join(",");
      return v === 1 ? `${e.wallet}|${picks}|${e.sig}` : `${e.wallet}|${entryStart(e)}|${picks}|${e.sig}`;
    });
  return [`solbuddy-picks-v${v}`, round, ...rows].join("\n");
}

/**
 * Grade one token for one grading window: the price at `start` (last hourly close at or before it, or the call price if
 * nobody traded since the call) against the close 24 hours later. Same rule as Proof-of-Call: crashed = ≤ 30%.
 */
export function windowOutcome(call: Call, candles: Ohlcv[], round: string, start: number, now: number): Outcome {
  const before = candles.filter((c) => c[0] + 3600 <= start && c[0] + 3600 > call.at).sort((a, b) => a[0] - b[0]);
  const p0 = before.length ? before[before.length - 1][4] : call.priceUsd;
  return gradeCall({ ...call, at: start, priceUsd: p0 }, candles, round, now);
}

export type PlayerStats = { wallet: string; rounds: number; graded: number; correct: number; counted: number; wins: number; ties: number; losses: number };

export const isRanked = (p: Pick<PlayerStats, "graded">) => p.graded >= MIN_RANKED_ROUNDS;

/** Leaderboard: ranked players (3+ graded rounds) first; then most correct calls, then the best record against the bot. */
export function rankPlayers(stats: PlayerStats[]): PlayerStats[] {
  return [...stats].sort((a, b) => Number(isRanked(b)) - Number(isRanked(a)) || b.correct - a.correct || b.wins - a.wins || a.counted - b.counted || (a.wallet < b.wallet ? -1 : 1));
}
