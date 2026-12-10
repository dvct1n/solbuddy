import { test } from "node:test";
import assert from "node:assert/strict";
import { walletHealth } from "../lib/health.ts";
import { replay, type Candle } from "../lib/replay-core.ts";

test("SOL + USDC wallet gets an A", () => {
  const h = walletHealth({ holdings: [
    { valueUsd: 500, isStableOrMajor: true, verdict: null },
    { valueUsd: 300, isStableOrMajor: true, verdict: null },
  ], unpricedCount: 0 });
  assert.equal(h.grade, "A");
});

test("wallet mostly in a high-risk memecoin gets D or F", () => {
  const h = walletHealth({ holdings: [
    { valueUsd: 900, isStableOrMajor: false, verdict: "high-risk" },
    { valueUsd: 100, isStableOrMajor: true, verdict: null },
  ], unpricedCount: 3 });
  assert.ok(h.grade === "D" || h.grade === "F", h.grade);
});

test("empty wallet is F, not a crash", () => {
  assert.equal(walletHealth({ holdings: [], unpricedCount: 0 }).grade, "F");
});

test("replay finds the crash and a red flag before it", () => {
  const start = Date.parse("2026-01-01T00:00:00Z") / 1000;
  const candles: Candle[] = [];
  // pump for 30h then dump 90%
  for (let i = 0; i < 40; i++) {
    const p = i < 30 ? 0.001 * (1 + i * 0.3) : 0.001;
    candles.push([start + i * 3600, p, p * 1.05, p * 0.95, p, 50_000]);
  }
  const r = replay(candles, new Date(start * 1000).toISOString(), {
    mintAuthority: "no", freezeAuthority: "no", isHoneypot: "unknown", developerHoldingPct: 1,
  });
  assert.ok(r.crash, "crash detected");
  assert.ok(r.firstRed, "red flag found");
  assert.ok(r.leadHours! > 0);
});

test("steady token never crashes", () => {
  const start = Date.parse("2025-01-01T00:00:00Z") / 1000;
  const candles: Candle[] = Array.from({ length: 100 }, (_, i) => [start + i * 3600, 1, 1.01, 0.99, 1, 1e6] as Candle);
  const r = replay(candles, "2024-01-01T00:00:00Z", { mintAuthority: "no", freezeAuthority: "no", isHoneypot: false, developerHoldingPct: 0 });
  assert.equal(r.crash, null);
  assert.equal(r.firstRed, null);
});
