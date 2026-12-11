// KarmaSplit: split a bill between friends, nudged by how each wallet did this week.
// Pure functions only, shared by the /split page (live preview) and the server (the amounts it freezes).

export const MIN_PEOPLE = 2;
export const MAX_TITLE = 40;
export const MAX_PEOPLE = 6;
export const MIN_BILL_VND = 10_000;
export const MAX_BILL_VND = 100_000_000;
/** At 100% karma, each 1% a wallet gained this week adds 3% to its weight (a wallet up 10% weighs 1.3). */
export const KARMA_MAX = 3;
/** Nobody pays less than a fifth of an even share's weight, however badly their week went. */
export const MIN_WEIGHT = 0.2;
/** A sane band for 1 USDC in VND. A rate outside it means a broken answer, and no split is made with it. */
export const VND_RATE_MIN = 15_000;
export const VND_RATE_MAX = 40_000;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Each person's weight. A wallet with no weekly change (empty, or no price history) counts as flat (0%). */
export function karmaWeights(pcts: (number | null)[], karma: number): number[] {
  const k = (KARMA_MAX * clamp(Number(karma) || 0, 0, 100)) / 100;
  return pcts.map((p) => Math.max(MIN_WEIGHT, 1 + (k * clamp(Number.isFinite(p as number) ? (p as number) : 0, -100, 200)) / 100));
}

/**
 * Split a bill in whole VND. Shares follow the weights and always add up to the bill exactly (largest remainder).
 * At karma 0 everyone pays the same.
 */
export function splitBill(billVnd: number, pcts: (number | null)[], karma: number): { shareVnd: number[]; sharePct: number[] } {
  const bill = Math.round(billVnd);
  const w = karmaWeights(pcts, karma);
  const sum = w.reduce((s, x) => s + x, 0);
  const exact = w.map((x) => (bill * x) / sum);
  const shareVnd = exact.map(Math.floor);
  let left = bill - shareVnd.reduce((s, x) => s + x, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    shareVnd[i]++;
    left--;
  }
  return { shareVnd, sharePct: w.map((x) => (x / sum) * 100) };
}

/** VND to USDC, rounded up to the cent so the person who paid never ends up short. */
export function vndToUsdc(vnd: number, vndPerUsdc: number): number {
  if (!(vnd > 0) || !(vndPerUsdc > 0)) return 0;
  return Math.max(0.01, Math.ceil(Math.round((vnd / vndPerUsdc) * 1e6) / 1e4) / 100);
}

/** USDC has 6 decimals: the exact on-chain amount for a cent-rounded USDC value. */
export const usdcBaseUnits = (usdc: number) => BigInt(Math.round(usdc * 100)) * 10_000n;

export function karmaLabel(karma: number): string {
  const k = clamp(Number(karma) || 0, 0, 100);
  if (k === 0) return "Even split";
  if (k <= 33) return "A little karma";
  if (k <= 66) return "Some karma";
  return "Full karma";
}

export const vnd = (n: number) => `${Math.round(n).toLocaleString("en-US")}₫`;
export const pctText = (p: number | null) => (p == null || !Number.isFinite(p) ? "no data" : `${p >= 0 ? "+" : ""}${p.toFixed(1)}%`);

/** Names and titles are shown on the shared bill page and in wallet apps: plain text, short (24 characters by default). */
export function cleanName(s: unknown, fallback: string, max = 24): string {
  const t = String(s ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...t].slice(0, max).join("").trim() || fallback;
}

export type SplitPerson = {
  name: string;
  wallet: string;
  /** 7-day change of the wallet's current holdings, in %. Only the percentage is stored or shown, never balances. */
  pct7d: number | null;
  sharePct: number;
  shareVnd: number;
  usdc: number;
  /** Solana Pay reference key: a random public key added to the payment, so we can find it on chain. */
  reference: string;
};

export type Split = {
  v: 1;
  id: string;
  title: string;
  createdAt: string;
  billVnd: number;
  /** VND for 1 USDC, from CoinGecko, when the bill was made. Amounts are frozen at this rate. */
  vndPerUsdc: number;
  rateAt: string;
  karma: number;
  /** Index of the person who paid the bill. They receive everyone's USDC and owe nothing. */
  payer: number;
  people: SplitPerson[];
};

export type Paid = { sig: string; from: string; at: string };
