import { test } from "node:test";
import assert from "node:assert/strict";
import { botPick, canonicalRound, pickMessage, rankPlayers, roundCalls, scorePicks, ROUND_SIZE } from "../lib/game-core.ts";
import type { Call, Outcome } from "../lib/calls-core.ts";

const call = (i: number, over: Partial<Call> = {}): Call => ({
  mint: `Mint${i}`.padEnd(44, "x"), symbol: `T${i}`, pool: `Pool${i}`, dex: "raydium", poolCreatedAt: null, at: 0, priceUsd: 1,
  liquidityUsd: 20_000, score: 10, verdict: "high-risk", reasons: [], ...over,
});

test("round: 5 tokens, fixed for a batch, at most 2 trending, prefers tradable new tokens", () => {
  const calls = [
    ...Array.from({ length: 6 }, (_, i) => call(i, { source: "trending", verdict: "looks-ok", score: 90 })),
    ...Array.from({ length: 20 }, (_, i) => call(100 + i, { source: "new", liquidityUsd: i < 5 ? 1_000 : 20_000 })),
  ];
  const r1 = roundCalls({ id: "2026-12-10T19", calls });
  const r2 = roundCalls({ id: "2026-12-10T19", calls: [...calls].reverse() });
  assert.equal(r1.length, ROUND_SIZE);
  assert.deepEqual(r1.map((c) => c.mint), r2.map((c) => c.mint));
  assert.equal(r1.filter((c) => c.source === "trending").length, 2);
  assert.ok(r1.every((c) => (c.liquidityUsd ?? 0) >= 5_000));
  assert.notDeepEqual(roundCalls({ id: "2026-12-10T20", calls }).map((c) => c.mint), r1.map((c) => c.mint));
});

test("scoring: crash/survive graded, no-trades void, bot pick is its committed verdict", () => {
  const out = (result: Outcome["result"]): Outcome => ({ mint: "", batch: "", checkedAt: 0, priceAfterUsd: null, changePct: null, worstPct: null, result });
  const outs = new Map<string, Outcome | undefined>([["a", out("crashed")], ["b", out("survived")], ["c", out("no-trades")], ["d", undefined]]);
  assert.deepEqual(scorePicks(["a", "b", "c", "d"], { a: "C", b: "C", c: "S", d: "S" }, outs), { correct: 1, counted: 2, pending: 1, voided: 1 });
  assert.equal(botPick({ verdict: "high-risk" }), "C");
  assert.equal(botPick({ verdict: "be-careful" }), "S");
});

test("signed message and committed round text are canonical", () => {
  const m = pickMessage("2026-12-10T19", "W", ["b", "a"], { a: "C", b: "S" });
  assert.equal(m.split("\n").slice(0, 5).join("|"), "SolBuddy Beat the Bot v1|round=2026-12-10T19|wallet=W|b:S|a:C");
  const t = canonicalRound("r", [
    { wallet: "b", picks: { y: "S", x: "C" }, sig: "s2", at: 2 },
    { wallet: "a", picks: { x: "S", y: "S" }, sig: "s1", at: 1 },
  ]);
  assert.equal(t, "solbuddy-picks-v1\nr\na|x:S,y:S|s1\nb|x:C,y:S|s2");
  const ranked = rankPlayers([
    { wallet: "a", rounds: 1, correct: 3, counted: 5, wins: 0, ties: 1, losses: 0 },
    { wallet: "b", rounds: 1, correct: 4, counted: 5, wins: 1, ties: 0, losses: 0 },
  ]);
  assert.equal(ranked[0].wallet, "b");
});
