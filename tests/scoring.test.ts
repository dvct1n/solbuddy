import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreToken, type ScoreInput } from "../lib/scoring.ts";

const now = new Date("2026-12-10T00:00:00Z");
const healthy: ScoreInput = {
  liquidityUsd: 5_000_000, volume24hUsd: 2_000_000, oldestPoolCreatedAt: "2024-01-01T00:00:00Z",
  priceChange24hPct: 3, top10HolderPct: 22, holderCount: 500_000, mintAuthority: "no", freezeAuthority: "no",
  isHoneypot: false, developerHoldingPct: 1, gtScore: 85, launchpadCompleted: undefined, now,
};

test("healthy token looks ok", () => {
  const r = scoreToken(healthy);
  assert.equal(r.verdict, "looks-ok");
  assert.ok(r.score >= 90);
});

test("freeze authority is a hard stop", () => {
  assert.equal(scoreToken({ ...healthy, freezeAuthority: "yes", oldestPoolCreatedAt: "2026-10-01T00:00:00Z", liquidityUsd: 300_000 }).verdict, "high-risk");
});

test("honeypot is a hard stop", () => {
  assert.equal(scoreToken({ ...healthy, isHoneypot: true }).verdict, "high-risk");
});

test("fresh low-liquidity concentrated memecoin is high risk", () => {
  const r = scoreToken({
    ...healthy, liquidityUsd: 4_000, volume24hUsd: 500, oldestPoolCreatedAt: "2026-12-09T20:00:00Z",
    top10HolderPct: 70, priceChange24hPct: 250, developerHoldingPct: 30, gtScore: 12, launchpadCompleted: false,
  });
  assert.equal(r.verdict, "high-risk");
  assert.ok(r.score < 20);
});

test("one warning sign means be careful", () => {
  assert.equal(scoreToken({ ...healthy, top10HolderPct: 60, oldestPoolCreatedAt: "2026-11-01T00:00:00Z" }).verdict, "be-careful");
});

test("stablecoin issuer authorities are warnings, not hard stops", () => {
  const r = scoreToken({ ...healthy, mintAuthority: "yes", freezeAuthority: "yes", isStablecoinOrMajor: true });
  assert.notEqual(r.verdict, "high-risk");
});

test("missing data is unknown, not ok", () => {
  const r = scoreToken({ ...healthy, top10HolderPct: null, isHoneypot: "unknown" });
  assert.equal(r.checks.find((c) => c.id === "holders")!.status, "unknown");
  assert.equal(r.checks.find((c) => c.id === "honeypot")!.status, "unknown");
});

// Shapes below mirror live CoinGecko responses observed on 2026-12-10.
test("established token with concentrated treasury holders is not high-risk (JUP-like)", () => {
  const r = scoreToken({ ...healthy, liquidityUsd: 3_136_897, volume24hUsd: 3_293_617, oldestPoolCreatedAt: "2024-03-19T03:11:43Z",
    priceChange24hPct: -0.78, top10HolderPct: 64.7, mintAuthority: "no", freezeAuthority: "no", isHoneypot: "unknown", developerHoldingPct: 0, gtScore: 89.6 });
  assert.notEqual(r.verdict, "high-risk");
  assert.equal(r.checks.find((c) => c.id === "holders")!.status, "warn");
});

test("1-day-old memecoin up 500% is high-risk (TWO-like)", () => {
  const r = scoreToken({ ...healthy, liquidityUsd: 83_694, volume24hUsd: 5_602_136, oldestPoolCreatedAt: "2026-12-09T12:10:13Z",
    priceChange24hPct: 535.8, top10HolderPct: 23.4, isHoneypot: "unknown", developerHoldingPct: 0.04, gtScore: 82.9, launchpadCompleted: true,
    now: new Date("2026-12-10T13:45:00Z") });
  assert.equal(r.verdict, "high-risk");
});

test("established token with active mint (issuer) is a warning, not high-risk (RENDER/USD1-like)", () => {
  const r = scoreToken({ ...healthy, mintAuthority: "yes", top10HolderPct: 70 });
  assert.notEqual(r.verdict, "high-risk");
});

test("new token with mint authority is still high-risk", () => {
  const r = scoreToken({ ...healthy, mintAuthority: "yes", oldestPoolCreatedAt: "2026-12-01T00:00:00Z", liquidityUsd: 50_000 });
  assert.equal(r.verdict, "high-risk");
});
