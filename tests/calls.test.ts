import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildCall, canonicalBatch, gradeCall, scoreboard, dueForGrading, batchId, memoText, type Batch, type CallInput, type Ohlcv, type Outcome } from "../lib/calls-core.ts";

const H = 3600;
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
  const batch: Batch = { id: "2026-12-10T17", at: T0, calls: [red, red2], hash: "x", receipt: null };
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
