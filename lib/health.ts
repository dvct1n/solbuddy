// Wallet Health Score: a simple A–F grade from the weekly digest. Pure function, unit tested.

export type HealthInput = {
  holdings: { valueUsd: number; isStableOrMajor: boolean; verdict: "looks-ok" | "be-careful" | "high-risk" | null }[];
  unpricedCount: number;
};

export type Health = {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  reasons: { text: string; impact: number }[];
  /** Share of the wallet's value (0–100) that is a major token or passed through a safety check. */
  checkedPct: number;
};

export function walletHealth(input: HealthInput): Health {
  const total = input.holdings.reduce((s, h) => s + h.valueUsd, 0);
  const reasons: Health["reasons"] = [];
  let score = 100;
  const add = (impact: number, text: string) => {
    if (impact === 0) return;
    score += impact;
    reasons.push({ text, impact });
  };

  if (total <= 0) {
    return { score: 0, grade: "F", reasons: [{ text: "No priced tokens in this wallet yet.", impact: -100 }], checkedPct: 0 };
  }

  const risky = input.holdings.filter((h) => h.verdict === "high-risk");
  const careful = input.holdings.filter((h) => h.verdict === "be-careful");
  const riskyShare = risky.reduce((s, h) => s + h.valueUsd, 0) / total;
  const carefulShare = careful.reduce((s, h) => s + h.valueUsd, 0) / total;

  add(-Math.round(riskyShare * 60), `${(riskyShare * 100).toFixed(0)}% of your money is in high-risk tokens.`);
  add(-Math.min(15, risky.length * 5), `You hold ${risky.length} high-risk token(s).`);
  add(-Math.round(carefulShare * 20), `${(carefulShare * 100).toFixed(0)}% is in tokens with warning signs.`);

  // A token we could not check is not a safe token. Count it as unknown risk instead of silently passing it.
  const unchecked = input.holdings.filter((h) => !h.isStableOrMajor && h.verdict == null);
  const uncheckedShare = unchecked.reduce((s, h) => s + h.valueUsd, 0) / total;
  add(
    -Math.round(uncheckedShare * 40),
    `${(uncheckedShare * 100).toFixed(0)}% is in tokens we could not safety-check this time, so treat this grade as a best guess.`,
  );

  const nonStable = input.holdings.filter((h) => !h.isStableOrMajor).sort((a, b) => b.valueUsd - a.valueUsd);
  const biggest = nonStable[0];
  if (biggest) {
    const share = biggest.valueUsd / total;
    if (share > 0.8) add(-15, `One small-cap token is ${(share * 100).toFixed(0)}% of your wallet. That's all eggs in one basket.`);
    else if (share > 0.6) add(-8, `One small-cap token is ${(share * 100).toFixed(0)}% of your wallet.`);
  }

  add(-Math.min(10, input.unpricedCount * 2), `${input.unpricedCount} unknown token(s), often spam airdrops. Don't interact with them.`);

  score = Math.max(0, Math.min(100, score));
  // No "A" unless at least 90% of the money was actually checked.
  if (uncheckedShare > 0.1) score = Math.min(score, 84);
  const grade = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";
  if (!reasons.length) reasons.push({ text: "No risky tokens and nothing too concentrated. Nice.", impact: 0 });
  return { score, grade, reasons, checkedPct: Math.round((1 - uncheckedShare) * 100) };
}
