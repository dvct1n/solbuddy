import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, karmaWeights, splitBill, usdcBaseUnits, vndToUsdc, MIN_WEIGHT } from "../lib/split-core.ts";

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

test("karma 0 splits evenly, whatever the weeks were", () => {
  const r = splitBill(900_000, [50, -20, null], 0);
  assert.deepEqual(r.shareVnd, [300_000, 300_000, 300_000]);
  r.sharePct.forEach((p) => assert.ok(Math.abs(p - 100 / 3) < 1e-9));
});

test("shares always add up to the bill exactly, in whole VND", () => {
  for (const bill of [10_000, 850_001, 1_234_567, 99_999_999]) {
    for (const karma of [0, 35, 100]) {
      const r = splitBill(bill, [12.3, -4.5, 0, 33.3, null, -99], karma);
      assert.equal(sum(r.shareVnd), bill);
      r.shareVnd.forEach((v) => assert.ok(Number.isInteger(v) && v > 0));
    }
  }
});

test("more karma: the wallet that gained pays more, the one that lost pays less", () => {
  const pcts = [20, 0, -10];
  const mild = splitBill(1_000_000, pcts, 30).shareVnd;
  const full = splitBill(1_000_000, pcts, 100).shareVnd;
  assert.ok(full[0] > mild[0] && mild[0] > 1_000_000 / 3);
  assert.ok(full[2] < mild[2] && mild[2] < 1_000_000 / 3);
  // Full karma: a wallet up 20% weighs 1 + 3 × 0.2 = 1.6 against 1.0 and 0.7.
  const w = karmaWeights(pcts, 100);
  assert.deepEqual(w.map((x) => Math.round(x * 100) / 100), [1.6, 1, 0.7]);
});

test("nobody's weight drops below the floor, and wild numbers are capped", () => {
  const w = karmaWeights([-95, 5000, NaN, null], 100);
  assert.equal(w[0], MIN_WEIGHT);
  assert.equal(w[1], 1 + 3 * 2); // +200% cap
  assert.equal(w[2], 1);
  assert.equal(w[3], 1);
});

test("VND to USDC rounds up to the cent, and the on-chain amount matches", () => {
  assert.equal(vndToUsdc(263_000, 26_300), 10);
  assert.equal(vndToUsdc(263_001, 26_300), 10.01);
  assert.equal(vndToUsdc(1, 26_300), 0.01);
  assert.equal(vndToUsdc(0, 26_300), 0);
  assert.equal(usdcBaseUnits(10.01), 10_010_000n);
  assert.equal(usdcBaseUnits(0.29), 290_000n);
});

test("names: plain short text, never empty", () => {
  assert.equal(cleanName("  Ann‮\u0000a  ", "x"), "Anna");
  assert.equal(cleanName("", "Friend 2"), "Friend 2");
  assert.equal(cleanName("x".repeat(40), "y").length, 24);
  assert.equal(cleanName("Birthday dinner at Pho Thin, Hanoi", "y", 40), "Birthday dinner at Pho Thin, Hanoi");
  assert.equal(cleanName("x".repeat(50), "y", 40).length, 40);
});
