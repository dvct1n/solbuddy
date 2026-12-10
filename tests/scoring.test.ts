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
  assert.equal(scoreToken({ ...healthy, freezeAuthority: "yes" }).verdict, "high-risk");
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
  assert.equal(scoreToken({ ...healthy, top10HolderPct: 60 }).verdict, "be-careful");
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
