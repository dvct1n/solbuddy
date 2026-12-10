// Proof-of-Call: pure logic (no network), unit tested.
// Every hour SolBuddy scores brand-new Solana tokens, commits a hash of those calls on Solana before anyone
// knows the outcome, and 24 hours later checks what really happened. Nothing here is simulated.
import { scoreToken, type Verdict } from "./scoring.ts";

export const OUTCOME_HOURS = 24;
/** A token "crashed" when its price 24h after the call is at most 30% of the price at the call (−70% or worse). */
export const CRASH_RATIO = 0.3;

export type CallInput = {
  mint: string;
  symbol: string;
  name: string;
  pool: string;
  dex: string;
  poolCreatedAt: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  top10HolderPct: number | null;
  holderCount: number | null;
  mintAuthority: string | null | undefined;
  freezeAuthority: string | null | undefined;
  isHoneypot: boolean | "unknown" | null | undefined;
  developerHoldingPct: number | null;
  gtScore: number | null;
  launchpadCompleted: boolean | null | undefined;
};

export type Call = {
  mint: string;
  symbol: string;
  pool: string;
  dex: string;
  poolCreatedAt: string | null;
  /** Unix seconds when the call was made. */
  at: number;
  priceUsd: number;
  liquidityUsd: number | null;
  score: number;
  verdict: Verdict;
  reasons: string[];
};

export type Batch = {
  id: string; // hour of the batch, e.g. "2026-12-10T17"
  at: number;
  calls: Call[];
  /** sha256 (hex) of canonicalBatch(calls). Committed on Solana in a memo. */
  hash: string;
  receipt: { signature: string; signer: string; cluster?: "mainnet" | "devnet" } | null;
};

export type Outcome = {
  mint: string;
  batch: string;
  checkedAt: number;
  /** Price at exactly call time + 24h: the last hourly close at or before then (no trades = price unchanged). */
  priceAfterUsd: number | null;
  changePct: number | null;
  /** Worst hourly low in the 24h after the call, as % change from the call price. */
  worstPct: number | null;
  /** crashed: ≤ −70% after 24h. survived: anything better. no-trades: nobody traded after the call. */
  result: "crashed" | "survived" | "no-trades";
};

export type Ohlcv = [number, number, number, number, number, number];

export function buildCall(input: CallInput, at: number): Call | null {
  if (input.priceUsd == null || !(input.priceUsd > 0)) return null; // can't grade a call without a starting price
  const r = scoreToken({
    liquidityUsd: input.liquidityUsd,
    volume24hUsd: input.volume24hUsd,
    oldestPoolCreatedAt: input.poolCreatedAt,
    priceChange24hPct: input.priceChange24hPct,
    top10HolderPct: input.top10HolderPct,
    holderCount: input.holderCount,
    mintAuthority: input.mintAuthority,
    freezeAuthority: input.freezeAuthority,
    isHoneypot: input.isHoneypot,
    developerHoldingPct: input.developerHoldingPct,
    gtScore: input.gtScore,
    launchpadCompleted: input.launchpadCompleted,
    now: new Date(at * 1000),
  });
  return {
    mint: input.mint,
    symbol: input.symbol,
    pool: input.pool,
    dex: input.dex,
    poolCreatedAt: input.poolCreatedAt,
    at,
    priceUsd: input.priceUsd,
    liquidityUsd: input.liquidityUsd,
    score: r.score,
    verdict: r.verdict,
    reasons: r.checks.filter((c) => c.status === "bad" || c.status === "warn").map((c) => c.issue!).filter(Boolean),
  };
}

/** Deterministic text of a batch: the exact bytes that are hashed and committed. Anyone can recompute it. */
export function canonicalBatch(id: string, calls: Call[]): string {
  const rows = [...calls]
    .sort((a, b) => a.mint.localeCompare(b.mint))
    .map((c) => [c.mint, c.pool, c.at, c.priceUsd, c.score, c.verdict].join("|"));
  return [`solbuddy-calls-v1`, id, ...rows].join("\n");
}

export function batchId(at: number): string {
  return new Date(at * 1000).toISOString().slice(0, 13); // "2026-12-10T17"
}

export function memoText(b: Pick<Batch, "id" | "hash" | "calls">): string {
  return `SolBuddy calls ${b.id}Z n=${b.calls.length} sha256=${b.hash}`;
}

/**
 * Grade a call from the pool's hourly candles (any order). Selected by timestamp, so it does not matter when the
 * grading job actually runs: the answer is always "what was the price 24 hours after the call".
 */
export function gradeCall(call: Call, candles: Ohlcv[], batch: string, now: number): Outcome {
  const end = call.at + OUTCOME_HOURS * 3600;
  // Candles that closed after the call and no later than call + 24h.
  const win = candles.filter((c) => c[0] + 3600 > call.at && c[0] + 3600 <= end).sort((a, b) => a[0] - b[0]);
  if (!win.length) {
    return { mint: call.mint, batch, checkedAt: now, priceAfterUsd: null, changePct: null, worstPct: null, result: "no-trades" };
  }
  const priceAfterUsd = win[win.length - 1][4];
  const worst = Math.min(...win.map((c) => c[3]).filter((x) => x > 0));
  const pct = (p: number) => ((p - call.priceUsd) / call.priceUsd) * 100;
  return {
    mint: call.mint,
    batch,
    checkedAt: now,
    priceAfterUsd,
    changePct: pct(priceAfterUsd),
    worstPct: Number.isFinite(worst) ? pct(worst) : null,
    result: priceAfterUsd <= call.priceUsd * CRASH_RATIO ? "crashed" : "survived",
  };
}

export const BUCKETS = [
  { id: "0-29", min: 0, max: 29 },
  { id: "30-44", min: 30, max: 44 },
  { id: "45-59", min: 45, max: 59 },
  { id: "60-100", min: 60, max: 100 },
] as const;

export function bucketOf(score: number): string {
  return (BUCKETS.find((b) => score >= b.min && score <= b.max) ?? BUCKETS[0]).id;
}

export type Tally = { graded: number; crashed: number; survived: number; noTrades: number; crashRate: number | null };

function tally(outs: Outcome[]): Tally {
  const crashed = outs.filter((o) => o.result === "crashed").length;
  const survived = outs.filter((o) => o.result === "survived").length;
  const noTrades = outs.filter((o) => o.result === "no-trades").length;
  const graded = crashed + survived;
  return { graded, crashed, survived, noTrades, crashRate: graded ? crashed / graded : null };
}

export type Scoreboard = {
  calls: number;
  batches: number;
  pending: number;
  overall: Tally;
  byVerdict: Record<Verdict, Tally>;
  byBucket: Record<string, Tally>;
  firstAt: number | null;
  lastAt: number | null;
};

/** Crash rates per verdict and per score bucket. Only calls whose 24h outcome is known are counted. */
export function scoreboard(batches: Batch[], outcomes: Map<string, Outcome>): Scoreboard {
  const all = batches.flatMap((b) => b.calls.map((c) => ({ c, o: outcomes.get(`${b.id}:${c.mint}`) ?? null })));
  const done = all.filter((x) => x.o) as { c: Call; o: Outcome }[];
  const by = (pred: (c: Call) => boolean) => tally(done.filter((x) => pred(x.c)).map((x) => x.o));
  const byBucket: Record<string, Tally> = {};
  for (const b of BUCKETS) byBucket[b.id] = by((c) => bucketOf(c.score) === b.id);
  const times = all.map((x) => x.c.at);
  return {
    calls: all.length,
    batches: batches.length,
    pending: all.length - done.length,
    overall: tally(done.map((x) => x.o)),
    byVerdict: {
      "high-risk": by((c) => c.verdict === "high-risk"),
      "be-careful": by((c) => c.verdict === "be-careful"),
      "looks-ok": by((c) => c.verdict === "looks-ok"),
    },
    byBucket,
    firstAt: times.length ? Math.min(...times) : null,
    lastAt: times.length ? Math.max(...times) : null,
  };
}

/** Calls old enough to grade (24h passed) that have no outcome yet. */
export function dueForGrading(batches: Batch[], outcomes: Map<string, Outcome>, now: number): { batch: string; call: Call }[] {
  const out: { batch: string; call: Call }[] = [];
  for (const b of batches) {
    if (now - b.at < (OUTCOME_HOURS + 1) * 3600) continue; // +1h so the last candle has closed and been indexed
    for (const c of b.calls) if (!outcomes.has(`${b.id}:${c.mint}`)) out.push({ batch: b.id, call: c });
  }
  return out;
}
