import { test } from "node:test";
import assert from "node:assert/strict";
import { botPick, canonicalRound, entryStart, isRanked, nextHour, pickMessage, rankPlayers, roundCalls, scorePicks, tickerKey, validStart, windowOutcome, ROUND_SIZE } from "../lib/game-core.ts";
import { buildCall, canonicalBatch, dailyReport, isDay, isTokenizedStock, looksLikeStablecoin, type Batch, type Ohlcv } from "../lib/calls-core.ts";
import { headline } from "../app/report/[day]/headline.ts";
import { launchScore } from "../lib/scoring.ts";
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
  ], 1);
  assert.equal(t, "solbuddy-picks-v1\nr\na|x:S,y:S|s1\nb|x:C,y:S|s2");
  const ranked = rankPlayers([
    { wallet: "a", rounds: 1, graded: 1, correct: 3, counted: 5, wins: 0, ties: 1, losses: 0 },
    { wallet: "b", rounds: 1, graded: 1, correct: 4, counted: 5, wins: 1, ties: 0, losses: 0 },
  ]);
  assert.equal(ranked[0].wallet, "b");
});

test("round never pads with untradable or extra trending tokens; too few eligible = no round", () => {
  const few = [
    ...Array.from({ length: 6 }, (_, i) => call(i, { source: "trending" })),
    call(100, { source: "new", liquidityUsd: 20_000 }),
    ...Array.from({ length: 10 }, (_, i) => call(200 + i, { source: "new", liquidityUsd: 100 })),
  ];
  assert.equal(roundCalls({ id: "2026-12-10T19", calls: few }).length, 3); // 2 trending + the 1 tradable new token
  assert.deepEqual(roundCalls({ id: "2026-12-10T19", calls: few.slice(6) }), []); // 1 eligible token: no round
  const r = roundCalls({ id: "2026-12-10T19", calls: few });
  assert.ok(r.filter((c) => c.source === "trending").length <= 2 && r.every((c) => (c.liquidityUsd ?? 0) >= 5_000));
});

test("batch text v3 hashes the fields that pick the round (source, liquidity)", () => {
  const a = [call(1, { source: "trending", liquidityUsd: 60_000 }), call(2)];
  const b = [call(1, { source: "new", liquidityUsd: 60_000 }), call(2)];
  assert.notEqual(canonicalBatch("x", a), canonicalBatch("x", b));
  assert.equal(canonicalBatch("x", a, 2), canonicalBatch("x", b, 2)); // old format kept for old batches
  assert.match(canonicalBatch("x", [call(3, { liquidityUsd: null })], 3), /^solbuddy-calls-v3\nx\nMint3x+\|Pool3\|0\|1\|10\|high-risk\|new\|$/);
});

test("batch text v4 adds the launch score; older formats ignore it", () => {
  const withLaunch = [call(3, { liquidityUsd: null, launch: 62 })];
  assert.match(canonicalBatch("x", withLaunch), /^solbuddy-calls-v4\nx\nMint3x+\|Pool3\|0\|1\|10\|high-risk\|new\|\|62$/);
  assert.match(canonicalBatch("x", [call(3, { liquidityUsd: null })]), /\|new\|\|$/);
  assert.equal(canonicalBatch("x", withLaunch, 3), canonicalBatch("x", [call(3, { liquidityUsd: null })], 3));
});

test("launch score: spreads brand-new launches, freeze or honeypot never look good, bot follows it", () => {
  const base = {
    liquidityUsd: 60_000, volume24hUsd: 80_000, priceChange24hPct: 40, top10HolderPct: 25, holderCount: 900,
    mintAuthority: "no", freezeAuthority: "no", isHoneypot: false, developerHoldingPct: 2, gtScore: 60, launchpadCompleted: true,
  } as const;
  const good = launchScore(base);
  const weak = launchScore({ ...base, liquidityUsd: 6_000, volume24hUsd: 1_500, top10HolderPct: 75, holderCount: 60, developerHoldingPct: 18, launchpadCompleted: false, gtScore: 10 });
  assert.ok(good >= 70, `good launch ${good}`);
  assert.ok(weak <= 25, `weak launch ${weak}`);
  assert.ok(launchScore({ ...base, freezeAuthority: "SomeAddress" }) <= 15);
  assert.equal(launchScore({ ...base, isHoneypot: true }), 0);
  assert.equal(botPick({ verdict: "high-risk", launch: good }), "S");
  assert.equal(botPick({ verdict: "high-risk", launch: weak }), "C");
  assert.equal(botPick({ verdict: "high-risk" }), "C"); // older calls keep the old rule
  assert.equal(botPick({ verdict: "be-careful" }), "S");
});

test("buildCall gives a launch score only to pools under 72h old", () => {
  const at = Date.parse("2026-12-11T09:00:00Z") / 1000;
  const input = {
    mint: "M", symbol: "S", name: "S", pool: "P", dex: "raydium", priceUsd: 1, liquidityUsd: 50_000, volume24hUsd: 50_000,
    priceChange24hPct: 10, top10HolderPct: 30, holderCount: 500, mintAuthority: "no", freezeAuthority: "no", isHoneypot: false,
    developerHoldingPct: 3, gtScore: 50, launchpadCompleted: true,
  };
  assert.equal(typeof buildCall({ ...input, poolCreatedAt: "2026-12-11T07:00:00Z" }, at)?.launch, "number");
  assert.equal(buildCall({ ...input, poolCreatedAt: "2026-12-01T07:00:00Z" }, at)?.launch, undefined);
});

test("2b: each player is graded from the first full hour after signing; the server only takes that hour", () => {
  const T = 1765393200 + 420; // 19:07 UTC
  assert.equal(nextHour(T), 1765396800);
  assert.equal(nextHour(1765396800), 1765400400); // exactly on the hour: the next one
  assert.ok(validStart(nextHour(T + 5000), T + 5000));
  assert.ok(!validStart(nextHour(T), T + 5000)); // an earlier hour (moves already visible) is refused
  assert.equal(entryStart({ at: T + 100 }), nextHour(T));
  const m = pickMessage("r", "W", ["a"], { a: "C" }, nextHour(T));
  assert.match(m, /^SolBuddy Beat the Bot v2\nround=r\nwallet=W\ngraded_from=2025-12-10T20:00Z\na:C/);

  // Token rugs in the first hour after the call (price 1 -> 0.01), then sits flat.
  const c = call(1, { at: T, priceUsd: 1 });
  const H = (t: number, o: number, l: number, cl: number): Ohlcv => [t, o, o, l, cl, 1];
  const candles: Ohlcv[] = [H(1765393200, 1, 0.01, 0.01)];
  for (let h = 1; h <= 28; h++) candles.push(H(1765393200 + h * 3600, 0.01, 0.01, 0.01));
  const early = windowOutcome(c, candles, "r", nextHour(T), 0);
  const late = windowOutcome(c, candles, "r", nextHour(T) + 3600, 0);
  assert.equal(early.result, "survived"); // graded from 20:00 the crash already happened: no free win for a late pick
  assert.equal(late.result, "survived");
  // A crash after the start still counts.
  const c2: Ohlcv[] = candles.map((k) => (k[0] >= nextHour(T) + 3 * 3600 ? H(k[0], 0.001, 0.001, 0.001) : H(k[0], 1, 1, 1)));
  assert.equal(windowOutcome(c, c2, "r", nextHour(T), 0).result, "crashed");
});

test("committed round text v2 includes each entry's grading start", () => {
  const t = canonicalRound("r", [{ wallet: "a", picks: { x: "S" }, sig: "s", at: 10, start: 3600, v: 2 }]);
  assert.equal(t, "solbuddy-picks-v2\nr\na|3600|x:S|s");
});

test("leaderboard ranks players with 3+ graded rounds above one lucky wallet", () => {
  const lucky = { wallet: "z", rounds: 1, graded: 1, correct: 5, counted: 5, wins: 1, ties: 0, losses: 0 };
  const steady = { wallet: "y", rounds: 3, graded: 3, correct: 9, counted: 15, wins: 1, ties: 1, losses: 1 };
  assert.ok(!isRanked(lucky) && isRanked(steady));
  assert.equal(rankPlayers([lucky, steady])[0].wallet, "y");
});

test("rounds from 07:00 UTC 11 Dec: one token per visible ticker, unknown symbols never merge", () => {
  const at = Date.parse("2026-12-11T07:10:00Z") / 1000;
  const c = (mint: string, symbol: string) => ({ mint, symbol, source: "new", liquidityUsd: 50_000, score: 50, verdict: "be-careful", at }) as any;
  const tricky = [c("M1", "MOONCAT "), c("M2", "MOON​CAT"), c("M3", "MOONCAT"), c("M4", "＄MOONCAT"), c("M5", " mooncat"), c("A1", "AAA"), c("B1", "BBB"), c("C1", "CCC")];
  const round = roundCalls({ id: "2026-12-11T07", at, calls: tricky });
  assert.equal(round.filter((x) => tickerKey(x.symbol) === "mooncat").length, 1);
  assert.equal(roundCalls({ id: "2026-12-11T07", at, calls: [c("U1", "?"), c("U2", "?"), c("U3", "?")] }).length, 3);
  // 05:00-06:59 rounds keep the first rule, so their token sets don't change
  const earlier = Date.parse("2026-12-11T06:30:00Z") / 1000;
  assert.equal(roundCalls({ id: "2026-12-11T06", at: earlier, calls: [c("U1", "?"), c("U2", "?"), c("U3", "?")] }).length, 0);
});

test("daily report: one UTC day, committed batches only, called-it vs missed, pending counted", () => {
  const call = (mint: string, verdict: Call["verdict"], at: number): Call => ({ mint, symbol: mint, pool: "p" + mint, dex: "d", poolCreatedAt: null, at, priceUsd: 1, liquidityUsd: 1, score: 10, verdict, reasons: [] });
  const t = Date.parse("2026-12-11T05:00:00Z") / 1000;
  const rc = { signature: "s", signer: "w" };
  const batches: Batch[] = [
    { id: "2026-12-11T05", at: t, hash: "h", receipt: rc, calls: [call("A", "high-risk", t), call("B", "high-risk", t), call("C", "looks-ok", t), call("D", "be-careful", t)] },
    { id: "2026-12-11T06", at: t + 3600, hash: "h", receipt: null, calls: [call("E", "high-risk", t + 3600)] },
    { id: "2026-12-12T00", at: t + 19 * 3600, hash: "h", receipt: rc, calls: [call("F", "high-risk", t + 19 * 3600)] },
  ];
  const o = (mint: string, chg: number, result: Outcome["result"]): Outcome => ({ mint, batch: "2026-12-11T05", checkedAt: 0, priceAfterUsd: 1 + chg / 100, changePct: chg, worstPct: chg, result });
  const outs = new Map<string, Outcome>([
    ["2026-12-11T05:A", o("A", -95, "crashed")],
    ["2026-12-11T05:B", o("B", 20, "survived")],
    ["2026-12-11T05:C", o("C", -80, "crashed")],
    ["2026-12-11T06:E", o("E", -99, "crashed")],
  ]);
  const r = dailyReport(batches, outs, "2026-12-11");
  assert.equal(r.calls, 4); // uncommitted T06 and next day's T00 left out
  assert.equal(r.graded, 3);
  assert.equal(r.pending, 1);
  assert.deepEqual([r.byVerdict["high-risk"].graded, r.byVerdict["high-risk"].crashed], [2, 1]);
  assert.deepEqual(r.calledIt.map((c) => c.mint), ["A"]);
  assert.deepEqual(r.missed.map((c) => c.mint), ["C"]);
  assert.equal(r.finalAt, t + 25 * 3600); // same +1h as dueForGrading
});

test("daily report: counts add up, flagged = all high-risk calls made, no false 'all graded', honest wording", () => {
  const t = Date.parse("2026-12-10T05:05:00Z") / 1000;
  const call = (mint: string, verdict: Call["verdict"]): Call => ({ mint, symbol: mint, pool: "p" + mint, dex: "d", poolCreatedAt: null, at: t, priceUsd: 1, liquidityUsd: 1, score: 10, verdict, reasons: [] });
  const calls = ["A", "B", "C", "D", "E"].map((m) => call(m, "high-risk")).concat([call("F", "looks-ok")]);
  const batches: Batch[] = [{ id: "2026-12-10T05", at: t, hash: "h", receipt: { signature: "s", signer: "w" }, calls }];
  const o = (mint: string, result: Outcome["result"], chg: number | null = -90): Outcome => ({ mint, batch: "2026-12-10T05", checkedAt: 0, priceAfterUsd: null, changePct: chg, worstPct: chg, result });
  const outs = new Map<string, Outcome>([
    ["2026-12-10T05:A", o("A", "crashed")],
    ["2026-12-10T05:B", o("B", "no-trades", null)],
    ["2026-12-10T05:C", o("C", "no-data", null)],
  ]);
  const r = dailyReport(batches, outs, "2026-12-10");
  assert.equal(r.graded + r.noTrades + r.noData + r.pending, r.calls);
  assert.deepEqual([r.graded, r.noTrades, r.noData, r.pending], [1, 1, 1, 3]);
  assert.equal(r.made["high-risk"], 5);
  const h = headline(r);
  assert.equal(h.title, "SolBuddy flagged 5 tokens high-risk on 2026-12-10: 1 of 1 graded crashed within 24h");
  assert.ok(!h.line.includes("n/a"), h.line);
  assert.match(h.line, /6 calls: 1 graded, 1 with no trades, 1 with no data, 3 pending/);
  const none = headline(dailyReport(batches, new Map(), "2026-12-10"));
  assert.equal(none.title, "SolBuddy flagged 5 tokens high-risk on 2026-12-10: none graded yet");
  assert.ok(!none.line.includes("n/a"), none.line);
});

test("isDay rejects dates that don't exist", () => {
  for (const d of ["2026-02-30", "2026-02-29", "2026-04-31", "0000-01-01", "2026-13-01", "abc"]) assert.equal(isDay(d), false, d);
  for (const d of ["2024-02-29", "2026-12-11", "2026-01-31"]) assert.equal(isDay(d), true, d);
});

test("skip rules: real stablecoins and tokenized stocks only, never ordinary names", () => {
  for (const [sym, name] of [["USDC", "USD Coin"], ["USD1", "World Liberty Financial USD"], ["USDG", "Global Dollar"], ["PYUSD", "PayPal USD"], ["USDe", "Ethena USDe"]])
    assert.equal(looksLikeStablecoin(sym, name, 1.0), true, sym);
  for (const [sym, name] of [["NEURO", "Neuro Agent"], ["EUREKA", "Eureka"], ["MUSDOG", "Musdog"], ["AMATEUR", "Amateur Hour"], ["STABLEX", "Stablex Cat"]])
    assert.equal(looksLikeStablecoin(sym, name, 1.0), false, sym);
  assert.equal(looksLikeStablecoin("USDC", "USD Coin", 5), false); // the price is part of the rule
  assert.equal(looksLikeStablecoin("EURC", "EURC", 1.08), true); // euro stablecoins trade near one euro in dollars
  assert.equal(looksLikeStablecoin("EURC", "Euro Coin", 1.17), true);
  assert.equal(looksLikeStablecoin("EUREKA", "Eureka", 1.08), false);
  assert.equal(looksLikeStablecoin("USDC", "USD Coin", 1.08), false);
  for (const [sym, name, price] of [["EUROCAT", "Euro Cat", 1.0], ["ESHIB", "Euro Shiba", 1.34], ["EURO", "Euro Pepe", 1.02], ["EURO", "EURO", 1.3], ["DOGE2", "Dollar Doge", 1.0]] as const)
    assert.equal(looksLikeStablecoin(sym, name, price), false, `${sym} ${name} ${price}`);
  assert.equal(looksLikeStablecoin("EUROe", "EUROe Stablecoin", 1.12), true);
  assert.equal(isTokenizedStock("Apple xStock AAPLx / USDC"), true);
  assert.equal(isTokenizedStock("Tesla (Ondo Tokenized Stock)"), true);
  assert.equal(isTokenizedStock("Tokenized Cat Coin"), false);
});

test("launch score: missing data never beats a known weak launch", () => {
  const unknown = launchScore({ liquidityUsd: null, volume24hUsd: null, priceChange24hPct: null, top10HolderPct: null, holderCount: null, mintAuthority: null, freezeAuthority: null, isHoneypot: null, developerHoldingPct: null, gtScore: null, launchpadCompleted: null });
  const weak = launchScore({ liquidityUsd: 4_000, volume24hUsd: null, priceChange24hPct: null, top10HolderPct: 80, holderCount: 40, mintAuthority: "no", freezeAuthority: "no", isHoneypot: false, developerHoldingPct: 20, gtScore: null, launchpadCompleted: undefined });
  assert.ok(unknown < weak, `${unknown} < ${weak}`);
});
