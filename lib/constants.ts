export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDT_MINT = "Es9vMFrzaCERmJfrF8H8sMWfXPtkk2xS7YuHkjNnEdd";

/** Tokens where a central issuer is expected (mint/freeze authority is normal). */
export const MAJORS = new Set<string>([SOL_MINT, USDC_MINT, USDT_MINT]);

/** Examples shown on the home page. Addresses only; all data is fetched live. */
export const EXAMPLES: { symbol: string; mint: string }[] = [
  { symbol: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { symbol: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { symbol: "USDC", mint: USDC_MINT },
];

/** Limits for one DCA / piggy-bank buy. The DCA Action enforces the same range. */
export const MIN_WEEKLY_USD = 1;
export const MAX_WEEKLY_USD = 1000;

export const APP_URL = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");

export function isLikelyMint(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
}

export function blinkUrl(actionPath: string): string {
  return `https://dial.to/?action=${encodeURIComponent(`solana-action:${APP_URL}${actionPath}`)}`;
}
