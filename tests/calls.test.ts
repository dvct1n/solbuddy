import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { calibrate, canonicalModel, crashProbability, MIN_CALIBRATION_SAMPLES, type Sample } from "../lib/calls-core.ts";
import { buildCall, canonicalBatch, gradeCall, scoreboard, dueForGrading, needsReceipt, batchId, memoText, memoHash, type Batch, type CallInput, type Ohlcv, type Outcome } from "../lib/calls-core.ts";

const H = 3600;
const RECEIPT = { signature: "sig", signer: "w", cluster: "devnet" as const };
const T0 = Date.parse("2026-12-10T17:05:00Z") / 1000;

const input = (over: Partial<CallInput> = {}): CallInput => ({
  mint: "Mint1111111111111111111111111111111111111111", symbol: "NEW", name: "New", pool: "Pool111111111111111111111111111111111111111", dex: "raydium",
  poolCreatedAt: new Date((T0 - 2 * H) * 1000).toISOString(), priceUsd: 1, liquidityUsd: 5_000, volume24hUsd: 20_000, priceChange24hPct: 300,
  top10HolderPct: 70, holderCount: 120, mintAuthority: "no", freezeAuthority: "no", isHoneypot: false, developerHoldingPct: 5, gtScore: null,
  launchpadCompleted: undefined, ...over,
});

test("calls: a brand-new thin token is called high-risk; no price means no call", () => {
  const c = buildCall(input(), T0)!;
  assert.equal(c.verdict, "high-risk");
  assert.ok(c.reasons.includes("Very new token"));
  assert.equal(buildCall(input({ priceUsd: null }), T0), null);
});

test("calls: canonical text and hash are deterministic regardless of order", () => {
  const a = buildCall(input({ mint: "A".repeat(32) }), T0)!;
  const b = buildCall(input({ mint: "B".repeat(32) }), T0)!;
  const h = (t: string) => createHash("sha256").update(t).digest("hex");
  assert.equal(h(canonicalBatch("2026-12-10T17", [a, b])), h(canonicalBatch("2026-12-10T17", [b, a])));
  assert.notEqual(h(canonicalBatch("2026-12-10T17", [a, b])), h(canonicalBatch("2026-12-10T17", [a])));
  assert.equal(batchId(T0), "2026-12-10T17");
  assert.match(memoText({ id: "2026-12-10T17", hash: "ab", calls: [a] }), /^SolBuddy calls 2026-12-10T17Z n=1 sha256=ab$/);
});

test("grading: uses the close at call + 24h, ignoring candles after that", () => {
  const c = buildCall(input(), T0)!;
  const candles: Ohlcv[] = [
    [T0 - H, 1, 1, 1, 1, 10], // before the call: ignored
    [T0 + 2 * H, 1, 1, 0.5, 0.6, 10],
    [T0 + 20 * H, 1, 1, 0.1, 0.2, 10], // last close inside the window: -80%
    [T0 + 30 * H, 1, 5, 1, 5, 10], // after 24h: ignored
  ];
  const o = gradeCall(c, candles, "b", T0 + 26 * H);
  assert.equal(o.result, "crashed");
  assert.equal(Math.round(o.changePct!), -80);
  assert.equal(Math.round(o.worstPct!), -90);
});

test("grading: no trades after the call is not counted as crashed or survived", () => {
  const c = buildCall(input(), T0)!;
  const o = gradeCall(c, [[T0 - 2 * H, 1, 1, 1, 1, 1]], "b", T0 + 26 * H);
  assert.equal(o.result, "no-trades");
});

test("scoreboard: crash rates per verdict; only due calls are graded", () => {
  const red = buildCall(input({ mint: "R".repeat(32) }), T0)!;
  const red2 = buildCall(input({ mint: "S".repeat(32) }), T0)!;
  const batch: Batch = { id: "2026-12-10T17", at: T0, calls: [red, red2], hash: "x", receipt: RECEIPT };
  const outcomes = new Map<string, Outcome>();
  assert.equal(dueForGrading([batch], outcomes, T0 + 10 * H).length, 0);
  assert.equal(dueForGrading([batch], outcomes, T0 + 26 * H).length, 2);
  outcomes.set(`${batch.id}:${red.mint}`, gradeCall(red, [[T0 + 3 * H, 1, 1, 0.1, 0.1, 1]], batch.id, T0 + 26 * H));
  outcomes.set(`${batch.id}:${red2.mint}`, gradeCall(red2, [[T0 + 3 * H, 1, 1, 0.9, 0.9, 1]], batch.id, T0 + 26 * H));
  const b = scoreboard([batch], outcomes);
  assert.equal(b.calls, 2);
  assert.equal(b.pending, 0);
  assert.equal(b.byVerdict["high-risk"].graded, 2);
  assert.equal(b.byVerdict["high-risk"].crashRate, 0.5);
});

// ---- Regressions from the Proof-of-Call review ----

test("canonical v2 sorts mints in byte order; v1 (first batches) keeps its old order", () => {
  const lower = buildCall(input({ mint: "Mg" + "7".repeat(42) }), T0)!;
  const upper = buildCall(input({ mint: "MK" + "7".repeat(42) }), T0)!;
  const v2 = canonicalBatch("2026-12-10T18", [lower, upper], 2).split("\n");
  assert.equal(v2[0], "solbuddy-calls-v2");
  assert.ok(v2[2].startsWith("MK") && v2[3].startsWith("Mg"), "byte order: uppercase K before lowercase g");
  const v1 = canonicalBatch("2026-12-10T17", [lower, upper], 1).split("\n");
  assert.equal(v1[0], "solbuddy-calls-v1");
  assert.equal(memoHash("SolBuddy calls X n=1 sha256=" + "a".repeat(64)), "a".repeat(64));
});

test("grading: worst low ignores the candle that opened before the call", () => {
  const c = buildCall(input(), T0)!; // called at 17:05
  const candles: Ohlcv[] = [
    [T0 - 5 * 60, 1, 1, 0.1, 1, 10], // 17:00 candle: its -90% wick happened before the call
    [T0 + 55 * 60, 1, 1, 1, 1, 10],
  ];
  const o = gradeCall(c, candles, "b", T0 + 26 * H);
  assert.equal(o.result, "survived");
  assert.equal(o.worstPct, 0);
});

test("record: uncommitted batches are not graded or counted; receipts retried only briefly", () => {
  const a = buildCall(input({ mint: "A".repeat(32) }), T0)!;
  const committed: Batch = { id: "2026-12-10T17", at: T0, calls: [a], hash: "x", receipt: RECEIPT };
  const lost: Batch = { id: "2026-12-10T16", at: T0 - H, calls: [a], hash: "y", receipt: null };
  const outcomes = new Map<string, Outcome>();
  assert.deepEqual(dueForGrading([committed, lost], outcomes, T0 + 30 * H).map((d) => d.batch), ["2026-12-10T17"]);
  outcomes.set(`${lost.id}:${a.mint}`, gradeCall(a, [[T0 + 3 * H, 1, 1, 0.1, 0.1, 1]], lost.id, T0 + 30 * H));
  const b = scoreboard([committed, lost], outcomes);
  assert.equal(b.calls, 1);
  assert.equal(b.overall.crashed, 0);
  assert.deepEqual(needsReceipt([committed, lost], T0).map((x) => x.id), ["2026-12-10T16"]);
  assert.deepEqual(needsReceipt([committed, lost], T0 + 3 * H), []);
});

test("grading queue: calls that keep failing go last, so they can't starve the rest", () => {
  const a = buildCall(input({ mint: "A".repeat(32) }), T0)!;
  const b2 = buildCall(input({ mint: "B".repeat(32) }), T0 + H)!;
  const old: Batch = { id: "2026-12-10T17", at: T0, calls: [a], hash: "x", receipt: RECEIPT };
  const newer: Batch = { id: "2026-12-10T18", at: T0 + H, calls: [b2], hash: "y", receipt: RECEIPT };
  const due = dueForGrading([old, newer], new Map(), T0 + 40 * H, new Map([[`${old.id}:${a.mint}`, 3]]));
  assert.deepEqual(due.map((d) => d.batch), ["2026-12-10T18", "2026-12-10T17"]);
  const noData: Outcome = { mint: a.mint, batch: old.id, checkedAt: 0, priceAfterUsd: null, changePct: null, worstPct: null, result: "no-data" };
  const board = scoreboard([old], new Map([[`${old.id}:${a.mint}`, noData]]));
  assert.equal(board.pending, 0);
  assert.equal(board.overall.graded + board.overall.noTrades, 0);
});

// ---- Self-calibrating score ----

function synth(n: number, seed = 1): Sample[] {
  let x = seed;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: n }, (_, i) => {
    const score = Math.floor(rnd() * 101);
    const pTrue = score < 30 ? 0.8 : score < 60 ? 0.4 : 0.08; // low scores really crash more
    return { score, crashed: rnd() < pTrue, at: i };
  });
}

test("calibration: needs enough graded calls, then is monotonic and beats the base rate out of sample", () => {
  assert.equal(calibrate(synth(MIN_CALIBRATION_SAMPLES - 1)), null);
  const cal = calibrate(synth(600))!;
  for (let i = 1; i < cal.bins.length; i++) assert.ok(cal.bins[i].p <= cal.bins[i - 1].p + 1e-12, "never higher for a better score");
  assert.ok(crashProbability(cal, 5).p > 0.6 && crashProbability(cal, 95).p < 0.2);
  assert.ok(cal.holdout && cal.holdout.skill > 0.2, `skill ${cal.holdout?.skill}`);
  assert.match(canonicalModel(cal), /^solbuddy-model-v1\ngraded=600\n0-9\|/);
});

test("calibration: a score that carries no signal shows no skill", () => {
  let x = 7;
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647);
  const noise = Array.from({ length: 600 }, (_, i) => ({ score: Math.floor(rnd() * 101), crashed: rnd() < 0.5, at: i }));
  const cal = calibrate(noise)!;
  assert.ok(cal.holdout!.skill < 0.05, `skill ${cal.holdout!.skill}`);
});
