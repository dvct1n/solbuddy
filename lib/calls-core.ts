// Proof-of-Call: pure logic (no network), unit tested.
// Every hour SolBuddy scores brand-new Solana tokens, commits a hash of those calls on Solana before anyone
// knows the outcome, and 24 hours later checks what really happened. Nothing here is simulated.
import { LAUNCH_MAX_AGE_HOURS, launchScore, scoreToken, type Verdict } from "./scoring.ts";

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
  /** Where the token came from: CoinGecko new_pools (default) or trending_pools. Hashed from batch text v3 on. */
  source?: "new" | "trending";
  /** Launch score (0-100) for tokens whose pool was under 72h old at call time. Hashed from batch text v4 on. */
  launch?: number;
};

export type Batch = {
  id: string; // hour of the batch, e.g. "2026-12-10T17"
  /** Canonical text format. Missing = 1 (first batches); then 2, 3; new batches use 4. */
  v?: 1 | 2 | 3 | 4;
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
  /**
   * crashed: ≤ −70% after 24h. survived: anything better. no-trades: nobody traded in the 24h after the call.
   * no-data: CoinGecko kept failing to return candles for this pool, so the call is left out of every rate.
   */
  result: "crashed" | "survived" | "no-trades" | "no-data";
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
    ...(isBrandNew(input.poolCreatedAt, at) ? { launch: launchScore(input) } : {}),
  };
}

/** Pool under 72h old at `at` (unix seconds). Unknown creation time counts as not brand-new. */
export function isBrandNew(poolCreatedAt: string | null, at: number): boolean {
  const t = Date.parse(poolCreatedAt ?? "");
  return Number.isFinite(t) && at * 1000 - t < LAUNCH_MAX_AGE_HOURS * 3_600_000;
}

export const CANONICAL_VERSION = 4 as const;

/**
 * Deterministic text of a batch: the exact bytes that are hashed and committed. Anyone can recompute it.
 * v4 (current): first line "solbuddy-calls-v4", then the batch id, then one row per call,
 * "mint|pool|at|priceUsd|score|verdict|source|liquidityUsd|launch" (source "new" or "trending", liquidity "" when
 * unknown, launch = launch score or "" for tokens 72h+ old). v3 is the same without the launch field. From v2 on,
 * rows sorted by mint in plain code-point (byte) order, joined with "\n", no trailing newline. Numbers use
 * JavaScript's default number-to-string. Source and liquidity are hashed because they decide which 5 tokens make the
 * Beat the Bot round. v2 had only the first six fields; v1 (the first batches) also sorted rows with localeCompare.
 * Both are kept only so those batches still verify.
 */
export function canonicalBatch(id: string, calls: Call[], v: 1 | 2 | 3 | 4 = CANONICAL_VERSION): string {
  const cmp = v === 1
    ? (a: Call, b: Call) => a.mint.localeCompare(b.mint)
    : (a: Call, b: Call) => (a.mint < b.mint ? -1 : a.mint > b.mint ? 1 : 0);
  const rows = [...calls].sort(cmp).map((c) => {
    const base = [c.mint, c.pool, c.at, c.priceUsd, c.score, c.verdict];
    const v3 = [...base, c.source ?? "new", c.liquidityUsd ?? ""];
    return (v >= 4 ? [...v3, c.launch ?? ""] : v >= 3 ? v3 : base).join("|");
  });
  return [`solbuddy-calls-v${v}`, id, ...rows].join("\n");
}

/** The sha256 a memo commits to, as written in memoText. */
export function memoHash(memo: string): string | null {
  return memo.match(/sha256=([0-9a-f]{64})/)?.[1] ?? null;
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
  // Worst low only from candles that opened at or after the call; the candle the call fell in may hold earlier lows.
  const worst = Math.min(...win.filter((c) => c[0] >= call.at).map((c) => c[3]).filter((x) => x > 0));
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

export const LAUNCH_BUCKETS = [
  { id: "0-39", min: 0, max: 39 },
  { id: "40-59", min: 40, max: 59 },
  { id: "60-100", min: 60, max: 100 },
] as const;

export type Scoreboard = {
  calls: number;
  batches: number;
  pending: number;
  overall: Tally;
  byVerdict: Record<Verdict, Tally>;
  byBucket: Record<string, Tally>;
  /** Brand-new tokens by launch score (calls from batch v4 on). Missing in records cached before it existed. */
  byLaunch?: Record<string, Tally>;
  firstAt: number | null;
  lastAt: number | null;
};

/** A batch counts in the record only once its hash is on Solana. */
export const isCommitted = (b: Pick<Batch, "receipt">) => Boolean(b.receipt?.signature);

/**
 * Crash rates per verdict and per score bucket. Only calls whose 24h outcome is known are counted, and only from
 * batches committed on Solana (a batch whose memo never landed was not provably made before the outcome).
 */
export function scoreboard(allBatches: Batch[], outcomes: Map<string, Outcome>): Scoreboard {
  const batches = allBatches.filter(isCommitted);
  const all = batches.flatMap((b) => b.calls.map((c) => ({ c, o: outcomes.get(`${b.id}:${c.mint}`) ?? null })));
  const done = all.filter((x) => x.o && x.o.result !== "no-data") as { c: Call; o: Outcome }[];
  const by = (pred: (c: Call) => boolean) => tally(done.filter((x) => pred(x.c)).map((x) => x.o));
  const byBucket: Record<string, Tally> = {};
  for (const b of BUCKETS) byBucket[b.id] = by((c) => bucketOf(c.score) === b.id);
  const byLaunch: Record<string, Tally> = {};
  for (const b of LAUNCH_BUCKETS) byLaunch[b.id] = by((c) => c.launch != null && c.launch >= b.min && c.launch <= b.max);
  const times = all.map((x) => x.c.at);
  return {
    calls: all.length,
    batches: batches.length,
    pending: all.filter((x) => !x.o).length,
    overall: tally(done.map((x) => x.o)),
    byVerdict: {
      "high-risk": by((c) => c.verdict === "high-risk"),
      "be-careful": by((c) => c.verdict === "be-careful"),
      "looks-ok": by((c) => c.verdict === "looks-ok"),
    },
    byBucket,
    byLaunch,
    firstAt: times.length ? Math.min(...times) : null,
    lastAt: times.length ? Math.max(...times) : null,
  };
}

/**
 * Committed calls old enough to grade (24h passed) that have no outcome yet. Calls that failed fewer times come
 * first, so a few pools CoinGecko can't serve never block the rest of the queue.
 */
export function dueForGrading(
  batches: Batch[],
  outcomes: Map<string, Outcome>,
  now: number,
  attempts: Map<string, number> = new Map(),
): { batch: string; call: Call; attempts: number }[] {
  const out: { batch: string; call: Call; attempts: number }[] = [];
  for (const b of batches) {
    if (!isCommitted(b)) continue;
    if (now - b.at < (OUTCOME_HOURS + 1) * 3600) continue; // +1h so the last candle has closed and been indexed
    for (const c of b.calls) {
      const k = `${b.id}:${c.mint}`;
      if (!outcomes.has(k)) out.push({ batch: b.id, call: c, attempts: attempts.get(k) ?? 0 });
    }
  }
  return out.sort((a, b) => a.attempts - b.attempts || a.call.at - b.call.at);
}

/** How long a batch whose memo failed may still be committed. Kept short so the receipt still predates the outcome. */
export const RECEIPT_RETRY_HOURS = 2;

/** Batches whose memo did not land yet and that may still be committed (within RECEIPT_RETRY_HOURS of the call). */
export function needsReceipt(batches: Batch[], now: number): Batch[] {
  return batches.filter((b) => !isCommitted(b) && now - b.at < RECEIPT_RETRY_HOURS * 3600);
}

// ---------------------------------------------------------------------------------------------------------------
// Self-calibrating score: turn the 0-100 score into a crash probability learned from SolBuddy's own graded calls.
// ---------------------------------------------------------------------------------------------------------------

export type CalBin = { min: number; max: number; n: number; crashed: number; p: number };
export type Calibration = {
  /** Fitted crash probability per 10-point score range (monotonic: a higher score never gets a higher crash chance). */
  bins: CalBin[];
  graded: number;
  /** Crash rate over all graded calls. */
  base: number;
  /**
   * Out-of-sample check: fit on the oldest 70% of graded calls, predict the newest 30%. Brier score (lower is better)
   * of the model vs. always predicting the training base rate; skill > 0 means the score beats that baseline.
   */
  holdout: { train: number; test: number; brier: number; brierBase: number; skill: number } | null;
};
export type Sample = { score: number; crashed: boolean; at: number };

/** Calls need this many graded outcomes before SolBuddy shows a probability. */
export const MIN_CALIBRATION_SAMPLES = 100;
const PRIOR = 4; // pseudo-observations pulling a thin bin toward the overall rate

const binOf = (score: number) => Math.min(9, Math.max(0, Math.floor(score / 10)));

/** Graded samples (crashed or survived) from committed batches. no-trades / no-data are not outcomes. */
export function samplesFrom(batches: Batch[], outcomes: Map<string, Outcome>): Sample[] {
  const out: Sample[] = [];
  for (const b of batches.filter(isCommitted)) for (const c of b.calls) {
    const o = outcomes.get(`${b.id}:${c.mint}`);
    if (o && (o.result === "crashed" || o.result === "survived")) out.push({ score: c.score, crashed: o.result === "crashed", at: c.at });
  }
  return out;
}

function fit(samples: Sample[]): { bins: CalBin[]; base: number } {
  const base = samples.length ? samples.filter((s) => s.crashed).length / samples.length : 0;
  const raw = Array.from({ length: 10 }, (_, i) => ({ min: i * 10, max: i === 9 ? 100 : i * 10 + 9, n: 0, crashed: 0, p: base }));
  for (const s of samples) {
    const b = raw[binOf(s.score)];
    b.n++;
    if (s.crashed) b.crashed++;
  }
  // Smoothed rates, then isotonic regression (pool adjacent violators) so p never rises with the score.
  const blocks = raw.map((b, i) => ({ from: i, to: i, w: b.n + PRIOR, v: (b.crashed + PRIOR * base) / (b.n + PRIOR) }));
  const stack: typeof blocks = [];
  for (const blk of blocks) {
    stack.push({ ...blk });
    while (stack.length > 1 && stack[stack.length - 2].v < stack[stack.length - 1].v) {
      const b2 = stack.pop()!, b1 = stack.pop()!;
      stack.push({ from: b1.from, to: b2.to, w: b1.w + b2.w, v: (b1.v * b1.w + b2.v * b2.w) / (b1.w + b2.w) });
    }
  }
  for (const blk of stack) for (let i = blk.from; i <= blk.to; i++) raw[i].p = blk.v;
  return { bins: raw, base };
}

export function calibrate(samples: Sample[]): Calibration | null {
  if (samples.length < MIN_CALIBRATION_SAMPLES) return null;
  const { bins, base } = fit(samples);
  let holdout: Calibration["holdout"] = null;
  const sorted = [...samples].sort((a, b) => a.at - b.at);
  const cut = Math.floor(sorted.length * 0.7);
  const train = sorted.slice(0, cut), test = sorted.slice(cut);
  if (train.length >= 70 && test.length >= 30) {
    const m = fit(train);
    const y = (s: Sample) => (s.crashed ? 1 : 0);
    const brier = test.reduce((a, s) => a + (m.bins[binOf(s.score)].p - y(s)) ** 2, 0) / test.length;
    const brierBase = test.reduce((a, s) => a + (m.base - y(s)) ** 2, 0) / test.length;
    holdout = { train: train.length, test: test.length, brier, brierBase, skill: brierBase > 0 ? 1 - brier / brierBase : 0 };
  }
  return { bins, graded: samples.length, base, holdout };
}

export function crashProbability(cal: Calibration, score: number): { p: number; bin: CalBin } {
  const bin = cal.bins[binOf(score)];
  return { p: bin.p, bin };
}

/** Exact text hashed and committed on Solana for a model version. */
export function canonicalModel(cal: Calibration): string {
  return ["solbuddy-model-v1", `graded=${cal.graded}`, ...cal.bins.map((b) => `${b.min}-${b.max}|${b.n}|${b.crashed}|${b.p.toFixed(4)}`)].join("\n");
}

/** One UTC day of calls (batches T00..T23 of that day), graded 24h later. */
export type DailyReport = {
  day: string; // "2026-12-11"
  /** Every committed call of the day: graded + noTrades + noData + pending. */
  calls: number;
  /** Calls with a crash/survive result: the denominator of every rate. */
  graded: number;
  /** Nobody traded in the 24 hours: no result, left out of the rates. */
  noTrades: number;
  /** CoinGecko never returned candles: no result, left out of the rates. */
  noData: number;
  /** Calls whose 24h outcome is not known yet. */
  pending: number;
  /** When the last batch of the day is due for grading (unix seconds); grading runs hourly after this. */
  finalAt: number;
  /** How many calls of each verdict were made that day, graded or not. */
  made: Record<Verdict, number>;
  byVerdict: Record<Verdict, Tally>;
  overall: Tally;
  /** High-risk calls that crashed, worst first. */
  calledIt: (Call & { batch: string; outcome: Outcome })[];
  /** Calls not marked high-risk that crashed anyway: shown so the report is honest about misses. */
  missed: (Call & { batch: string; outcome: Outcome })[];
};

/** A real calendar day "YYYY-MM-DD" (no Feb 30), from 2020 on. */
export function isDay(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d < "2020-01-01") return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
}

/** Build the report for one UTC day. Only batches committed on Solana count, same as the scoreboard. */
export function dailyReport(allBatches: Batch[], outcomes: Map<string, Outcome>, day: string): DailyReport {
  const batches = allBatches.filter((b) => isCommitted(b) && b.id.startsWith(`${day}T`));
  const all = batches.flatMap((b) => b.calls.map((c) => ({ c: { ...c, batch: b.id }, o: outcomes.get(`${b.id}:${c.mint}`) ?? null })));
  const known = all.filter((x) => x.o) as { c: Call & { batch: string }; o: Outcome }[];
  const by = (pred: (c: Call) => boolean) => tally(known.filter((x) => pred(x.c)).map((x) => x.o));
  const count = (r: Outcome["result"]) => known.filter((x) => x.o.result === r).length;
  const crashed = known.filter((x) => x.o.result === "crashed").map((x) => ({ ...x.c, outcome: x.o }));
  const worst = (a: { outcome: Outcome }, b: { outcome: Outcome }) => (a.outcome.changePct ?? 0) - (b.outcome.changePct ?? 0);
  const lastBatchAt = batches.length ? Math.max(...batches.map((b) => b.at)) : Date.parse(`${day}T23:00:00Z`) / 1000;
  const made = (v: Verdict) => all.filter((x) => x.c.verdict === v).length;
  return {
    day,
    calls: all.length,
    graded: count("crashed") + count("survived"),
    noTrades: count("no-trades"),
    noData: count("no-data"),
    pending: all.length - known.length,
    // Same rule as dueForGrading: a batch is graded once it is 24h + 1h old.
    finalAt: lastBatchAt + (OUTCOME_HOURS + 1) * 3600,
    made: { "high-risk": made("high-risk"), "be-careful": made("be-careful"), "looks-ok": made("looks-ok") },
    byVerdict: {
      "high-risk": by((c) => c.verdict === "high-risk"),
      "be-careful": by((c) => c.verdict === "be-careful"),
      "looks-ok": by((c) => c.verdict === "looks-ok"),
    },
    overall: tally(known.map((x) => x.o)),
    calledIt: crashed.filter((c) => c.verdict === "high-risk").sort(worst),
    missed: crashed.filter((c) => c.verdict !== "high-risk").sort(worst),
  };
}

/**
 * Tokenized stocks (xStocks, Ondo tokenized stocks...) keep mint/freeze authority by design and don't rug: not what
 * the record measures. Matched on the product names only, so an ordinary token called "Tokenized Cat" is still called.
 */
export function isTokenizedStock(name: string): boolean {
  return /\bxstocks?\b/i.test(name) || /tokeni[sz]ed (stock|equit|share|etf|fund)/i.test(name);
}

/**
 * A dollar or euro stablecoin that CoinGecko left uncategorised (seen: USDG, USD1, EURC): a stablecoin ticker (USDC,
 * USD1, PYUSD, EURC, EUROe...), the word "USD" or an explicit stablecoin name, at a price near $1 (dollar) or near one
 * euro in dollars. Substrings never count, so Neuro, Eureka or Musdog are still called.
 */
export function looksLikeStablecoin(symbol: string, name: string, priceUsd: number | null): boolean {
  if (priceUsd == null || !(priceUsd > 0)) return false;
  const sym = symbol.trim();
  // A meme can be called "Dollar Doge" or "Euro Cat": a plain word in the name is not enough, the ticker or an explicit
  // stablecoin name is. Euro coins trade at the euro's dollar price, which has stayed within $1.03-1.25 since 2023.
  const stableName = /\b(stablecoin|usd coin|dollar coin|euro coin)\b/i.test(name);
  const usd = /^usd[a-z0-9]{0,2}$/i.test(sym) || /^[a-z]{1,3}usd[a-z0-9]?$/i.test(sym) || /\busd\b/i.test(name) || (stableName && !/euro/i.test(name));
  const eur = /^eur[a-z0-9]{0,2}$/i.test(sym) || (stableName && /euro/i.test(name));
  return (usd && priceUsd > 0.97 && priceUsd < 1.03) || (eur && priceUsd > 1.03 && priceUsd < 1.25);
}
