// Beat the Bot: pure game logic (no network, no node APIs), shared by the server and the browser.
// Every hour the newest committed batch becomes a round. Players predict, for 5 of its tokens, whether each one loses
// 70%+ within 24 hours (C = crash) or not (S = survive), and sign their picks with their wallet. SolBuddy's own pick is
// its committed verdict: high-risk means crash. 24 hours later both are graded from the same CoinGecko outcomes.
import type { Batch, Call, Outcome } from "./calls-core.ts";

export const ROUND_SIZE = 5;
/** Picks for a round are accepted for this long after its calls were made. */
export const PICK_WINDOW_HOURS = 2;

export type Guess = "C" | "S";
export type Entry = { wallet: string; picks: Record<string, Guess>; sig: string; at: number };

/** FNV-1a, so the round's tokens are a fixed, reproducible choice that nobody (us included) picks by hand. */
function rank(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The 5 tokens of a round: up to 2 established (trending) tokens, the rest new ones that can actually trade. */
export function roundCalls(batch: Pick<Batch, "id" | "calls">): Call[] {
  const ordered = [...batch.calls].sort((a, b) => rank(batch.id + a.mint) - rank(batch.id + b.mint));
  const tradable = (c: Call) => (c.liquidityUsd ?? 0) >= 5_000;
  const out: Call[] = [];
  const add = (list: Call[], max: number) => {
    for (const c of list) {
      if (out.length >= ROUND_SIZE || max <= 0) break;
      if (out.includes(c)) continue;
      out.push(c);
      max--;
    }
  };
  add(ordered.filter((c) => c.source === "trending"), 2);
  add(ordered.filter((c) => c.source !== "trending" && tradable(c)), ROUND_SIZE);
  add(ordered, ROUND_SIZE);
  return out;
}

/** The exact text a player signs. */
export function pickMessage(round: string, wallet: string, mints: string[], picks: Record<string, Guess>): string {
  return [
    "SolBuddy Beat the Bot v1",
    `round=${round}`,
    `wallet=${wallet}`,
    ...mints.map((m) => `${m}:${picks[m]}`),
    "C = loses 70% or more within 24h, S = does not.",
  ].join("\n");
}

export const botPick = (c: Pick<Call, "verdict">): Guess => (c.verdict === "high-risk" ? "C" : "S");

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

/** Text committed on Solana once a round closes: every entry, sorted by wallet in byte order. */
export function canonicalRound(round: string, entries: Entry[]): string {
  const rows = [...entries]
    .sort((a, b) => (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0))
    .map((e) => `${e.wallet}|${Object.keys(e.picks).sort().map((m) => `${m}:${e.picks[m]}`).join(",")}|${e.sig}`);
  return ["solbuddy-picks-v1", round, ...rows].join("\n");
}

export type PlayerStats = { wallet: string; rounds: number; correct: number; counted: number; wins: number; ties: number; losses: number };

/** Leaderboard: most correct calls first, then the best record against the bot. */
export function rankPlayers(stats: PlayerStats[]): PlayerStats[] {
  return [...stats].sort((a, b) => b.correct - a.correct || b.wins - a.wins || a.counted - b.counted || (a.wallet < b.wallet ? -1 : 1));
}
