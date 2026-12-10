// Regression tests for the issues found in the adversarial review. Each one pins the honest behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { replay, type Candle } from "../lib/replay-core.ts";
import { walletHealth } from "../lib/health.ts";
import { scoreToken, verdictHeadline } from "../lib/scoring.ts";

const H = 3600;
const safeFacts = { mintAuthority: "no", freezeAuthority: "no", isHoneypot: false, developerHoldingPct: 0 } as const;

test("replay: 24h change uses real hours, not 24 candles, when hours have no trades", () => {
  // One trade every 6 hours, +3% each time => about +12.6% per real day.
  const start = Date.parse("2024-01-01T00:00:00Z") / 1000;
  const candles: Candle[] = [];
  let p = 1;
  for (let k = 0; k < 60; k++) {
    candles.push([start + k * 6 * H, p, p, p, p, 20_000]);
    p *= 1.03;
  }
  const r = replay(candles, new Date(start * 1000 - 30 * 86400 * 1000).toISOString(), safeFacts);
  // With 4 trades per day, no point should ever see more than ~+13% in 24h, so volatility never warns.
  for (const pt of r.points.slice(5)) assert.notEqual(pt.verdict, "high-risk");
});

test("replay: 24h volume only counts candles inside the last 24 hours", () => {
  const start = Date.parse("2024-01-01T00:00:00Z") / 1000;
  // A $50K burst, then one tiny trade 3 days later: that later hour must see thin activity, not $50K.
  const candles: Candle[] = [
    [start, 1, 1, 1, 1, 50_000],
    [start + 72 * H, 1, 1, 1, 1, 10],
  ];
  const r = replay(candles, new Date((start - 30 * 86400) * 1000).toISOString(), safeFacts);
  assert.equal(r.points[1].verdict, "be-careful"); // thin trading (< $1K) is one "bad"
});

test("replay: majors use the same issuer rule as the live check (USDC is not red all history)", () => {
  const start = Date.parse("2023-01-01T00:00:00Z") / 1000;
  const candles: Candle[] = Array.from({ length: 200 }, (_, i) => [start + i * H, 1, 1, 1, 1, 1_000_000] as Candle);
  const facts = { mintAuthority: "yes", freezeAuthority: "yes", isHoneypot: false, developerHoldingPct: 0, isStablecoinOrMajor: true };
  const r = replay(candles, "2021-01-01T00:00:00Z", facts);
  assert.equal(r.firstRed, null);
  assert.ok(r.points.every((p) => p.verdict !== "high-risk"));
});

test("replay: lead time only counts the red stretch that runs into the crash", () => {
  const start = Date.parse("2024-01-01T00:00:00Z") / 1000;
  const candles: Candle[] = [];
  // Launch hour +150% (red), then calm for 40 days, then -90%.
  candles.push([start, 1, 2.5, 1, 2.5, 100_000]);
  for (let i = 1; i < 960; i++) candles.push([start + i * H, 2.5, 2.5, 2.5, 2.5, 100_000]);
  candles.push([start + 960 * H, 2.5, 2.5, 0.25, 0.25, 100_000]);
  const r = replay(candles, new Date(start * 1000).toISOString(), safeFacts);
  assert.ok(r.firstRed && r.firstRed.t === start, "first red at launch is still reported");
  assert.ok(r.crash);
  assert.equal(r.redBeforeCrash, null);
  assert.equal(r.leadHours, null);
});

test("replay: liquidity and holders (no history) are not scored as unknowns", () => {
  const start = Date.parse("2024-01-01T00:00:00Z") / 1000;
  const candles: Candle[] = Array.from({ length: 5 }, (_, i) => [start + i * H, 1, 1, 1, 1, 50_000] as Candle);
  const r = replay(candles, new Date(start * 1000).toISOString(), { mintAuthority: null, freezeAuthority: null, isHoneypot: null, developerHoldingPct: null });
  // Only "very new" is bad; missing authority data must not push a flat new token to high-risk on its own.
  assert.equal(r.points[0].verdict, "be-careful");
});

test("health: unchecked non-major holdings count as unknown risk, never an automatic A", () => {
  const holdings = [
    ...Array.from({ length: 9 }, () => ({ valueUsd: 900, isStableOrMajor: false, verdict: null })),
    { valueUsd: 100, isStableOrMajor: true, verdict: null },
  ];
  const h = walletHealth({ holdings, unpricedCount: 0 });
  assert.notEqual(h.grade, "A");
  assert.ok(h.checkedPct < 10);
  assert.ok(!h.reasons.some((r) => r.text.includes("Nice")));
});

test("health: a failed check can't turn an F into an A", () => {
  const failed = walletHealth({ holdings: [{ valueUsd: 1000, isStableOrMajor: false, verdict: null }], unpricedCount: 0 });
  assert.ok(failed.score < 85);
  assert.notEqual(failed.grade, "A");
});

test("health: a fully checked clean wallet still gets an A", () => {
  const h = walletHealth({ holdings: [
    { valueUsd: 500, isStableOrMajor: true, verdict: null },
    { valueUsd: 400, isStableOrMajor: false, verdict: "looks-ok" },
    { valueUsd: 300, isStableOrMajor: false, verdict: "looks-ok" },
  ], unpricedCount: 0 });
  assert.equal(h.grade, "A");
  assert.equal(h.checkedPct, 100);
});

const base = {
  liquidityUsd: 5_000_000, volume24hUsd: 1_000_000, oldestPoolCreatedAt: "2022-01-01T00:00:00Z", priceChange24hPct: 1,
  top10HolderPct: 20, holderCount: 100_000, mintAuthority: "no", freezeAuthority: "no", isHoneypot: false,
  developerHoldingPct: 0, gtScore: 80, launchpadCompleted: undefined,
} as const;

test("scoring: a major token with 95% in ten wallets gets a holder warning", () => {
  const r = scoreToken({ ...base, top10HolderPct: 95, isStablecoinOrMajor: true });
  assert.equal(r.checks.find((c) => c.id === "holders")!.status, "warn");
});

test("scoring: no 'passes our basic checks' when mint, freeze and honeypot are all unknown", () => {
  const r = scoreToken({ ...base, mintAuthority: null, freezeAuthority: null, isHoneypot: "unknown", developerHoldingPct: null, top10HolderPct: null });
  assert.equal(r.unverified, true);
  assert.notEqual(r.verdict, "looks-ok");
  assert.doesNotMatch(verdictHeadline(r.verdict, "XYZ", r.unverified), /passes our basic checks/);
});

test("scoring: USDC-like major (new top pools, issuer authorities) is not flagged as new or risky", () => {
  const r = scoreToken({ ...base, oldestPoolCreatedAt: new Date(Date.now() - 2 * 86400_000).toISOString(), mintAuthority: "yes", freezeAuthority: "yes", isHoneypot: "unknown", developerHoldingPct: null, isStablecoinOrMajor: true });
  assert.equal(r.checks.find((c) => c.id === "age")!.status, "ok");
  assert.equal(r.verdict, "looks-ok");
});
