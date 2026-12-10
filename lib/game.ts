import "server-only";
// Beat the Bot, server side: accept signed picks, commit each closed round on Solana, grade and rank players.
import { createHash, createPublicKey, verify } from "node:crypto";
import bs58 from "bs58";
import { getBatch, loadOutcomes } from "./calls";
import { isCommitted, type Batch, type Outcome } from "./calls-core";
import { hget, hgetall, hset, hsetnx } from "./store";
import { writeMemo } from "./receipt";
import {
  PICK_WINDOW_HOURS, botPick, canonicalRound, pickMessage, rankPlayers, roundCalls, scorePicks,
  type Entry, type Guess, type PlayerStats, type RoundScore,
} from "./game-core";

const PICKS = (round: string) => `solbuddy:game:picks:${round}`; // wallet -> Entry
const ROUNDS = "solbuddy:game:rounds"; // round -> RoundCommit
const META = "solbuddy:game:meta"; // "board" -> GameBoard
/** A closed round's picks may still be committed for this long (well before its 24h outcomes exist). */
const COMMIT_RETRY_HOURS = 6;

export type RoundCommit = { round: string; players: number; hash: string | null; receipt: Batch["receipt"]; closedAt: number };

const ROUND_ID = /^\d{4}-\d{2}-\d{2}T\d{2}$/;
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

export const isOpen = (b: Pick<Batch, "at">, now: number) => now - b.at < PICK_WINDOW_HOURS * 3600;

export type SubmitResult = { ok: true; entry: Entry } | { ok: false; status: number; error: string };

export async function submitPicks(input: { round: unknown; wallet: unknown; picks: unknown; signature: unknown }, now = Math.floor(Date.now() / 1000)): Promise<SubmitResult> {
  const { round, wallet, picks, signature } = input;
  if (typeof round !== "string" || !ROUND_ID.test(round)) return { ok: false, status: 400, error: "bad round" };
  if (typeof wallet !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return { ok: false, status: 400, error: "bad wallet" };
  if (typeof signature !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(signature)) return { ok: false, status: 400, error: "bad signature" };
  const batch = await getBatch(round);
  if (!batch || !isCommitted(batch)) return { ok: false, status: 404, error: "no such round" };
  if (!isOpen(batch, now)) return { ok: false, status: 409, error: "this round is closed; try the newest one" };
  const mints = roundCalls(batch).map((c) => c.mint);
  const p = (picks ?? {}) as Record<string, unknown>;
  if (typeof picks !== "object" || Object.keys(p).length !== mints.length || mints.some((m) => p[m] !== "C" && p[m] !== "S")) {
    return { ok: false, status: 400, error: "pick crash or survive for every token" };
  }
  const clean = Object.fromEntries(mints.map((m) => [m, p[m] as Guess]));
  if (!verifySig(wallet, pickMessage(round, wallet, mints, clean), signature)) return { ok: false, status: 401, error: "signature does not match" };
  const entry: Entry = { wallet, picks: clean, sig: signature, at: now };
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

/** Commit every round whose pick window closed: one memo with the sha256 of all its signed picks. */
export async function commitRounds(batches: Batch[], now = Math.floor(Date.now() / 1000)): Promise<number> {
  const done = await hgetall(ROUNDS);
  let n = 0;
  for (const b of batches) {
    if (!isCommitted(b) || isOpen(b, now)) continue;
    const prev = done[b.id] ? (JSON.parse(done[b.id]) as RoundCommit) : null;
    if (prev && (prev.receipt || prev.players === 0)) continue;
    const closedAt = b.at + PICK_WINDOW_HOURS * 3600;
    if (now - closedAt > COMMIT_RETRY_HOURS * 3600 && !prev) {
      // Too late to prove the picks predate the outcome; record that, and never count them.
      const list = await entries(b.id);
      await hset(ROUNDS, b.id, JSON.stringify({ round: b.id, players: list.length, hash: null, receipt: null, closedAt } satisfies RoundCommit));
      continue;
    }
    if (prev && now - closedAt > COMMIT_RETRY_HOURS * 3600) continue;
    const list = await entries(b.id);
    if (!list.length) {
      await hset(ROUNDS, b.id, JSON.stringify({ round: b.id, players: 0, hash: null, receipt: null, closedAt } satisfies RoundCommit));
      continue;
    }
    const hash = createHash("sha256").update(canonicalRound(b.id, list)).digest("hex");
    let receipt: Batch["receipt"] = null;
    try {
      receipt = await writeMemo(`SolBuddy picks ${b.id}Z n=${list.length} sha256=${hash}`);
    } catch (e) {
      console.error("picks receipt failed", b.id, e instanceof Error ? e.message : e);
    }
    await hset(ROUNDS, b.id, JSON.stringify({ round: b.id, players: list.length, hash, receipt, closedAt } satisfies RoundCommit));
    if (receipt) n++;
  }
  return n;
}

export async function getRoundText(round: string): Promise<string | null> {
  if (!ROUND_ID.test(round)) return null;
  const list = await entries(round);
  return list.length ? canonicalRound(round, list) : null;
}

export type RoundResult = {
  round: string;
  players: number;
  receipt: Batch["receipt"];
  hash: string | null;
  bot: RoundScore;
  tokens: { mint: string; symbol: string; score: number; bot: Guess; result: Outcome["result"] | null; changePct: number | null }[];
};

export type GameBoard = { leaderboard: PlayerStats[]; rounds: RoundResult[]; players: number; updatedAt: number };

/** Grade committed rounds and rank players. Only rounds whose picks are on Solana count. */
export async function refreshGame(batches: Batch[]): Promise<GameBoard> {
  const commits = Object.values(await hgetall(ROUNDS)).map((v) => JSON.parse(v) as RoundCommit).filter((r) => r.receipt && r.players > 0);
  const byId = new Map(batches.map((b) => [b.id, b]));
  const outcomes = await loadOutcomes();
  const stats = new Map<string, PlayerStats>();
  const rounds: RoundResult[] = [];
  for (const rc of commits.sort((a, b) => (a.round < b.round ? 1 : -1))) {
    const b = byId.get(rc.round);
    if (!b) continue;
    const calls = roundCalls(b);
    const mints = calls.map((c) => c.mint);
    const outs = new Map<string, Outcome | undefined>(mints.map((m) => [m, outcomes.get(`${b.id}:${m}`)]));
    const bot = scorePicks(mints, Object.fromEntries(calls.map((c) => [c.mint, botPick(c)])), outs);
    for (const e of await entries(b.id)) {
      const s = scorePicks(mints, e.picks, outs);
      const st = stats.get(e.wallet) ?? { wallet: e.wallet, rounds: 0, correct: 0, counted: 0, wins: 0, ties: 0, losses: 0 };
      st.rounds++;
      st.correct += s.correct;
      st.counted += s.counted;
      if (s.pending === 0 && s.counted > 0) {
        if (s.correct > bot.correct) st.wins++;
        else if (s.correct === bot.correct) st.ties++;
        else st.losses++;
      }
      stats.set(e.wallet, st);
    }
    rounds.push({
      round: b.id, players: rc.players, receipt: rc.receipt, hash: rc.hash, bot,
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

/** One player's result in one round (for the share page). */
export async function getPlayerRound(round: string, wallet: string): Promise<{ entry: Entry; batch: Batch; me: RoundScore; bot: RoundScore; commit: RoundCommit | null; outcomes: Map<string, Outcome | undefined> } | null> {
  const entry = await getEntry(round, wallet);
  const batch = entry ? await getBatch(round) : null;
  if (!entry || !batch) return null;
  const calls = roundCalls(batch);
  const mints = calls.map((c) => c.mint);
  const all = await Promise.all(mints.map((m) => hget("solbuddy:calls:outcomes", `${round}:${m}`)));
  const outcomes = new Map<string, Outcome | undefined>(mints.map((m, i) => [m, all[i] ? (JSON.parse(all[i]!) as Outcome) : undefined]));
  const cv = await hget(ROUNDS, round);
  return {
    entry, batch, outcomes,
    me: scorePicks(mints, entry.picks, outcomes),
    bot: scorePicks(mints, Object.fromEntries(calls.map((c) => [c.mint, botPick(c)])), outcomes),
    commit: cv ? (JSON.parse(cv) as RoundCommit) : null,
  };
}
