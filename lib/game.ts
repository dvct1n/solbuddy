import "server-only";
// Beat the Bot, server side: accept signed picks, commit each closed round on Solana, grade and rank players.
import { createHash, createPublicKey, verify } from "node:crypto";
import bs58 from "bs58";
import { getBatch } from "./calls";
import { getPoolOhlcv } from "./coingecko";
import { OUTCOME_HOURS, isCommitted, type Batch, type Outcome } from "./calls-core";
import { hget, hgetall, hset, hsetnx, incrWithTtl } from "./store";
import { writeMemo } from "./receipt";
import {
  PICK_WINDOW_HOURS, botPick, canonicalRound, entryStart, nextHour, pickMessage, rankPlayers, roundCalls, scorePicks, validStart, windowOutcome,
  type Entry, type Guess, type PlayerStats, type RoundScore,
} from "./game-core";

const PICKS = (round: string) => `solbuddy:game:picks:${round}`; // wallet -> Entry (everything submitted)
const ROUNDS = "solbuddy:game:rounds"; // round -> RoundCommit
const SNAPSHOT = "solbuddy:game:snapshot"; // round -> Entry[]: exactly the entries hashed into the round's memo
const OUTCOMES = "solbuddy:game:outcomes"; // "round|mint" -> { [start]: Outcome }
const ATTEMPTS = "solbuddy:game:attempts"; // "round|mint" -> failed candle fetches
const META = "solbuddy:game:meta"; // "board" -> GameBoard
/** A closed round's picks may still be committed for this long (well before any of its outcomes exist). */
const COMMIT_RETRY_HOURS = 6;
/** Wait this long after the close before taking the snapshot, so a submission that passed the time check lands first. */
const CLOSE_GRACE_SECONDS = 120;
/** One person with many wallets: at most this many entries per network address per round. */
const MAX_ENTRIES_PER_IP = 3;
const MAX_GRADE_ATTEMPTS = 6;
const MAX_GRADES_PER_RUN = 40;

export type RoundCommit = { round: string; v?: 1 | 2; players: number; hash: string | null; receipt: Batch["receipt"]; closedAt: number };

const ROUND_ID = /^\d{4}-\d{2}-\d{2}T\d{2}$/;
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

function verifySig(wallet: string, message: string, sigB58: string): boolean {
  try {
    const pub = bs58.decode(wallet);
    const sig = bs58.decode(sigB58);
    if (pub.length !== 32 || sig.length !== 64) return false;
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(pub)]), format: "der", type: "spki" });
    return verify(null, Buffer.from(message, "utf8"), key, Buffer.from(sig));
  } catch {
    return false;
  }
}

export const closesAt = (b: Pick<Batch, "at">) => b.at + PICK_WINDOW_HOURS * 3600;
export const isOpen = (b: Pick<Batch, "at">, now: number) => now < closesAt(b);
/** The window SolBuddy's own round summary is graded on: the first full hour after the calls. */
export const roundStart = (b: Pick<Batch, "at">) => nextHour(b.at);

export type SubmitResult = { ok: true; entry: Entry } | { ok: false; status: number; error: string };

export async function submitPicks(
  input: { round: unknown; wallet: unknown; picks: unknown; signature: unknown; start: unknown },
  ip: string | null,
  now = Math.floor(Date.now() / 1000),
): Promise<SubmitResult> {
  const { round, wallet, picks, signature, start } = input;
  if (typeof round !== "string" || !ROUND_ID.test(round)) return { ok: false, status: 400, error: "bad round" };
  if (typeof wallet !== "string" || !WALLET.test(wallet)) return { ok: false, status: 400, error: "bad wallet" };
  if (typeof signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(signature)) return { ok: false, status: 400, error: "bad signature" };
  const batch = await getBatch(round);
  if (!batch || !isCommitted(batch)) return { ok: false, status: 404, error: "no such round" };
  if (!isOpen(batch, now)) return { ok: false, status: 409, error: "this round is closed; try the newest one" };
  const mints = roundCalls(batch).map((c) => c.mint);
  if (!mints.length) return { ok: false, status: 404, error: "this hour has no round" };
  if (typeof start !== "number" || !validStart(start, now)) {
    return { ok: false, status: 400, error: "the hour turned while you were signing (or your device clock is off): please sign again" };
  }
  const p = (picks ?? {}) as Record<string, unknown>;
  if (typeof picks !== "object" || Object.keys(p).length !== mints.length || mints.some((m) => p[m] !== "C" && p[m] !== "S")) {
    return { ok: false, status: 400, error: "pick crash or survive for every token" };
  }
  const clean = Object.fromEntries(mints.map((m) => [m, p[m] as Guess]));
  if (!verifySig(wallet, pickMessage(round, wallet, mints, clean, start), signature)) return { ok: false, status: 401, error: "signature does not match" };
  if (await getEntry(round, wallet)) return { ok: false, status: 409, error: "you already played this round" };
  if (ip) {
    // Only a salted hash of the address is kept, and only until the round is long closed.
    const salt = process.env.IP_HASH_SALT || process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
    const h = createHash("sha256").update(`${salt}|${round}|${ip}`).digest("hex").slice(0, 24);
    if ((await incrWithTtl(`solbuddy:game:ip:${round}:${h}`, 4 * 3600)) > MAX_ENTRIES_PER_IP) {
      return { ok: false, status: 429, error: `at most ${MAX_ENTRIES_PER_IP} wallets per network per round` };
    }
  }
  const entry: Entry = { wallet, picks: clean, sig: signature, at: now, start, v: 2 };
  if (!(await hsetnx(PICKS(round), wallet, JSON.stringify(entry)))) return { ok: false, status: 409, error: "you already played this round" };
  return { ok: true, entry };
}

export async function getEntry(round: string, wallet: string): Promise<Entry | null> {
  if (!ROUND_ID.test(round)) return null;
  const v = await hget(PICKS(round), wallet);
  return v ? (JSON.parse(v) as Entry) : null;
}

async function entries(round: string): Promise<Entry[]> {
  return Object.values(await hgetall(PICKS(round))).map((v) => JSON.parse(v) as Entry);
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

async function getCommit(round: string): Promise<RoundCommit | null> {
  const v = await hget(ROUNDS, round);
  return v ? (JSON.parse(v) as RoundCommit) : null;
}

/**
 * The entries a round's memo commits to. Rounds committed with a snapshot use exactly that; the first rounds (v1, no
 * snapshot) use the entries signed before the close, and only if they still hash to the memo.
 */
async function committedEntries(rc: RoundCommit): Promise<Entry[]> {
  const snap = await hget(SNAPSHOT, rc.round);
  if (snap) return JSON.parse(snap) as Entry[];
  if (!rc.hash) return [];
  const list = (await entries(rc.round)).filter((e) => e.at < rc.closedAt);
  return sha256(canonicalRound(rc.round, list, rc.v ?? 1)) === rc.hash ? list : [];
}

/** Commit every round whose pick window closed: one memo with the sha256 of all its signed picks. */
export async function commitRounds(batches: Batch[], now = Math.floor(Date.now() / 1000)): Promise<number> {
  const done = await hgetall(ROUNDS);
  let n = 0;
  for (const b of batches) {
    if (!isCommitted(b) || now < closesAt(b) + CLOSE_GRACE_SECONDS) continue;
    const prev = done[b.id] ? (JSON.parse(done[b.id]) as RoundCommit) : null;
    if (prev && (prev.receipt || prev.players === 0)) continue;
    const closedAt = closesAt(b);
    const late = now - closedAt > COMMIT_RETRY_HOURS * 3600;
    if (late) {
      // Too late to prove the picks predate the outcome: record that once, and never count them.
      if (!prev) {
        const list = await entries(b.id);
        await hset(ROUNDS, b.id, JSON.stringify({ round: b.id, v: 2, players: list.length, hash: null, receipt: null, closedAt } satisfies RoundCommit));
      }
      continue;
    }
    // Freeze the entry list once: a retry after a failed memo hashes exactly the same entries, and anything that lands
    // after the snapshot is never counted.
    const signedInTime = (await entries(b.id)).filter((e) => e.at < closedAt);
    await hsetnx(SNAPSHOT, b.id, JSON.stringify(signedInTime));
    const list = JSON.parse((await hget(SNAPSHOT, b.id)) ?? "[]") as Entry[];
    if (!list.length) {
      await hset(ROUNDS, b.id, JSON.stringify({ round: b.id, v: 2, players: 0, hash: null, receipt: null, closedAt } satisfies RoundCommit));
      continue;
    }
    const hash = sha256(canonicalRound(b.id, list, 2));
    let receipt: Batch["receipt"] = null;
    try {
      receipt = await writeMemo(`SolBuddy picks ${b.id}Z n=${list.length} sha256=${hash}`);
    } catch (e) {
      console.error("picks receipt failed", b.id, e instanceof Error ? e.message : e);
    }
    await hset(ROUNDS, b.id, JSON.stringify({ round: b.id, v: 2, players: list.length, hash, receipt, closedAt } satisfies RoundCommit));
    if (receipt) n++;
  }
  return n;
}

/** The exact text committed on Solana for a round; null until the round is committed (picks stay hidden while open). */
export async function getRoundText(round: string): Promise<string | null> {
  if (!ROUND_ID.test(round)) return null;
  const rc = await getCommit(round);
  if (!rc?.hash) return null;
  const list = await committedEntries(rc);
  return list.length ? canonicalRound(round, list, rc.v ?? 1) : null;
}

type WindowOutcomes = Record<string, Outcome>; // start (unix seconds) -> outcome

/**
 * Grade committed rounds. Each token is graded once per grading start used in the round (each player's, plus the
 * round's own first hour), from one candle fetch, once the last of those 24-hour windows is over.
 */
export async function gradeRounds(batches: Batch[], now = Math.floor(Date.now() / 1000)): Promise<number> {
  const [commits, have, attemptsRaw] = await Promise.all([hgetall(ROUNDS), hgetall(OUTCOMES), hgetall(ATTEMPTS)]);
  const byId = new Map(batches.map((b) => [b.id, b]));
  const jobs: { key: string; round: string; call: Batch["calls"][number]; starts: number[]; tried: number }[] = [];
  for (const v of Object.values(commits)) {
    const rc = JSON.parse(v) as RoundCommit;
    const b = byId.get(rc.round);
    if (!b || !rc.receipt || !rc.players) continue;
    const list = await committedEntries(rc);
    const starts = [...new Set([roundStart(b), ...list.map(entryStart)])].sort((x, y) => x - y);
    if (now < starts[starts.length - 1] + OUTCOME_HOURS * 3600 + 600) continue; // last window not over yet
    for (const call of roundCalls(b)) {
      const key = `${rc.round}|${call.mint}`;
      if (have[key]) continue;
      jobs.push({ key, round: rc.round, call, starts, tried: Number(attemptsRaw[key]) || 0 });
    }
  }
  let n = 0;
  for (const j of jobs.sort((a, b) => a.tried - b.tried).slice(0, MAX_GRADES_PER_RUN)) {
    const last = j.starts[j.starts.length - 1];
    const before = last + OUTCOME_HOURS * 3600 + 3600;
    try {
      const candles = await getPoolOhlcv(j.call.pool, j.call.mint, "hour", Math.ceil((before - j.call.at) / 3600) + 3, 0, before);
      const out: WindowOutcomes = Object.fromEntries(j.starts.map((s) => [s, windowOutcome(j.call, candles, j.round, s, now)]));
      await hset(OUTCOMES, j.key, JSON.stringify(out));
      n++;
    } catch {
      if (j.tried + 1 >= MAX_GRADE_ATTEMPTS) {
        const nd: Outcome = { mint: j.call.mint, batch: j.round, checkedAt: now, priceAfterUsd: null, changePct: null, worstPct: null, result: "no-data" };
        await hset(OUTCOMES, j.key, JSON.stringify(Object.fromEntries(j.starts.map((s) => [s, nd]))));
      } else {
        await hset(ATTEMPTS, j.key, String(j.tried + 1));
      }
    }
  }
  return n;
}

export type RoundResult = {
  round: string;
  players: number;
  receipt: Batch["receipt"];
  hash: string | null;
  /** SolBuddy on the round's own window (from `from`, the first full hour after the calls). */
  from: number;
  bot: RoundScore;
  tokens: { mint: string; symbol: string; score: number; bot: Guess; result: Outcome["result"] | null; changePct: number | null }[];
};

export type GameBoard = { leaderboard: PlayerStats[]; rounds: RoundResult[]; players: number; updatedAt: number };

const outcomesAt = (all: Record<string, string>, round: string, mints: string[], start: number) =>
  new Map<string, Outcome | undefined>(mints.map((m) => {
    const v = all[`${round}|${m}`];
    return [m, v ? (JSON.parse(v) as WindowOutcomes)[start] : undefined];
  }));

/** Rank players. Only rounds whose picks are on Solana count, and only the entries that memo commits to. */
export async function refreshGame(batches: Batch[]): Promise<GameBoard> {
  const commits = Object.values(await hgetall(ROUNDS)).map((v) => JSON.parse(v) as RoundCommit).filter((r) => r.receipt && r.players > 0);
  const byId = new Map(batches.map((b) => [b.id, b]));
  const all = await hgetall(OUTCOMES);
  const stats = new Map<string, PlayerStats>();
  const rounds: RoundResult[] = [];
  for (const rc of commits.sort((a, b) => (a.round < b.round ? 1 : -1))) {
    const b = byId.get(rc.round);
    if (!b) continue;
    const calls = roundCalls(b);
    const mints = calls.map((c) => c.mint);
    const botPicks = Object.fromEntries(calls.map((c) => [c.mint, botPick(c)]));
    const list = await committedEntries(rc);
    for (const e of list) {
      // Player and SolBuddy are graded on the same 24 hours: the ones after this player signed.
      const outs = outcomesAt(all, b.id, mints, entryStart(e));
      const s = scorePicks(mints, e.picks, outs);
      const bot = scorePicks(mints, botPicks, outs);
      const st = stats.get(e.wallet) ?? { wallet: e.wallet, rounds: 0, graded: 0, correct: 0, counted: 0, wins: 0, ties: 0, losses: 0 };
      st.rounds++;
      st.correct += s.correct;
      st.counted += s.counted;
      if (s.pending === 0 && s.counted > 0) {
        st.graded++;
        if (s.correct > bot.correct) st.wins++;
        else if (s.correct === bot.correct) st.ties++;
        else st.losses++;
      }
      stats.set(e.wallet, st);
    }
    const from = roundStart(b);
    const outs = outcomesAt(all, b.id, mints, from);
    rounds.push({
      round: b.id, players: list.length, receipt: rc.receipt, hash: rc.hash, from, bot: scorePicks(mints, botPicks, outs),
      tokens: calls.map((c) => {
        const o = outs.get(c.mint);
        return { mint: c.mint, symbol: c.symbol, score: c.score, bot: botPick(c), result: o?.result ?? null, changePct: o?.changePct ?? null };
      }),
    });
  }
  const board: GameBoard = { leaderboard: rankPlayers([...stats.values()]).slice(0, 50), rounds: rounds.slice(0, 24), players: stats.size, updatedAt: Math.floor(Date.now() / 1000) };
  await hset(META, "board", JSON.stringify(board));
  return board;
}

export async function getGameBoard(): Promise<GameBoard | null> {
  const v = await hget(META, "board").catch(() => null);
  return v ? (JSON.parse(v) as GameBoard) : null;
}

/**
 * Where an entry stands. open: round still taking picks (picks stay hidden). counted: in the memo on Solana.
 * committing: closed, memo not landed yet (still being retried). not-counted: never made it onto Solana.
 */
export type EntryStatus = "open" | "committing" | "counted" | "not-counted";

/** One player's result in one round (for the share page). */
export async function getPlayerRound(round: string, wallet: string, now = Math.floor(Date.now() / 1000)): Promise<{
  entry: Entry; batch: Batch; status: EntryStatus; start: number; me: RoundScore; bot: RoundScore; commit: RoundCommit | null; outcomes: Map<string, Outcome | undefined>;
} | null> {
  const entry = await getEntry(round, wallet);
  const batch = entry ? await getBatch(round) : null;
  if (!entry || !batch) return null;
  const calls = roundCalls(batch);
  const mints = calls.map((c) => c.mint);
  const commit = await getCommit(round);
  let status: EntryStatus;
  if (isOpen(batch, now)) status = "open";
  else if (commit?.receipt) status = (await committedEntries(commit)).some((e) => e.wallet === wallet && e.sig === entry.sig) ? "counted" : "not-counted";
  else status = now - closesAt(batch) <= COMMIT_RETRY_HOURS * 3600 && !(commit && commit.hash === null) ? "committing" : "not-counted";
  const start = entryStart(entry);
  const raw = await Promise.all(mints.map((m) => hget(OUTCOMES, `${round}|${m}`)));
  const outcomes = new Map<string, Outcome | undefined>(mints.map((m, i) => [m, raw[i] ? (JSON.parse(raw[i]!) as WindowOutcomes)[start] : undefined]));
  return {
    entry, batch, status, start, commit, outcomes,
    me: scorePicks(mints, entry.picks, outcomes),
    bot: scorePicks(mints, Object.fromEntries(calls.map((c) => [c.mint, botPick(c)])), outcomes),
  };
}
