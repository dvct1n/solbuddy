import "server-only";
import { getPoolOhlcv, getTokensMulti, type TokenMarket } from "./coingecko";
import { getWalletHoldings } from "./solana";
import { checkToken } from "./safety";
import { MAJORS } from "./constants";
import { usd } from "./scoring";
import type { PiggyGoal } from "./store";
import { walletHealth, type Health } from "./health";

export type DigestLine = {
  mint: string;
  symbol: string;
  name: string;
  image: string | null;
  amount: number;
  priceUsd: number;
  valueUsd: number;
  price7dAgoUsd: number | null;
  change7dUsd: number | null;
  change7dPct: number | null;
  risk?: { verdict: string; reason: string } | null;
};

export type Digest = {
  wallet: string;
  totalUsd: number;
  total7dAgoUsd: number | null;
  change7dUsd: number | null;
  change7dPct: number | null;
  lines: DigestLine[];
  unpricedCount: number;
  bestMover: DigestLine | null;
  worstMover: DigestLine | null;
  warnings: { symbol: string; mint: string; verdict: string; reason: string }[];
  piggy?: { goal: PiggyGoal; savedUsd: number; progressPct: number } | null;
  health: Health;
  summary: string[];
  generatedAt: string;
  source: "CoinGecko";
  /** True when CoinGecko failed for part of the digest (a safety check or last week's price): never cached. */
  partial?: boolean;
};

const MAX_LINES = 10;

/**
 * The token's price exactly 7 days ago, from its pool's hourly candles (newest first).
 * Candles only exist for hours with trades, so we pick by timestamp: the last candle that closed at or before
 * "now − 7 days". No trades since then means the price was still that close. 200 candles always reach back
 * 7 days (a week has only 168 hours), so a missing value means the pool is younger than 7 days.
 */
async function sevenDayAgoPrice(mint: string, poolId: string | undefined, nowSec: number): Promise<number | null | "failed"> {
  if (!poolId) return null;
  try {
    const candles = await getPoolOhlcv(poolId, mint, "hour", 200, 1800);
    const target = nowSec - 7 * 86_400;
    const ref = candles.find((c) => c[0] + 3600 <= target);
    const close = ref?.[4];
    return close != null && Number.isFinite(close) && close > 0 ? close : null;
  } catch {
    return "failed";
  }
}

/** The wallet's priced holdings (largest first) and the top lines we show, from Solana + CoinGecko. */
async function pricedHoldings(wallet: string) {
  const holdings = await getWalletHoldings(wallet);
  const mints = holdings.map((h) => h.mint);
  const { tokens } = mints.length ? await getTokensMulti(mints) : { tokens: new Map<string, TokenMarket>() };

  let unpricedCount = 0;
  const priced: DigestLine[] = [];
  for (const h of holdings) {
    const t = tokens.get(h.mint);
    const price = t?.price_usd ? Number(t.price_usd) : NaN;
    if (!t || !Number.isFinite(price)) {
      unpricedCount++;
      continue;
    }
    priced.push({
      mint: h.mint,
      symbol: t.symbol,
      name: t.name,
      image: t.image_url,
      amount: h.amount,
      priceUsd: price,
      valueUsd: h.amount * price,
      price7dAgoUsd: null,
      change7dUsd: null,
      change7dPct: null,
    });
  }
  priced.sort((a, b) => b.valueUsd - a.valueUsd);
  const lines = priced.filter((l) => l.valueUsd >= 0.5).slice(0, MAX_LINES);
  return { tokens, priced, lines, unpricedCount };
}

/** Fill in each line's price 7 days ago (from its top pool's hourly candles). Returns how many lookups failed. */
async function addWeekPrices(lines: DigestLine[], tokens: Map<string, TokenMarket>): Promise<number> {
  let failedPrices = 0;
  await Promise.all(
    lines.map(async (l) => {
      const poolId = (tokens.get(l.mint) as any)?._topPoolIds?.[0];
      const p7 = await sevenDayAgoPrice(l.mint, poolId, Math.floor(Date.now() / 1000));
      if (p7 === "failed") failedPrices++;
      else if (p7 != null) {
        l.price7dAgoUsd = p7;
        l.change7dUsd = l.amount * (l.priceUsd - p7);
        l.change7dPct = ((l.priceUsd - p7) / p7) * 100;
      }
    }),
  );
  return failedPrices;
}

/** "Same tokens as now, held all week": the change of the lines that have a price 7 days ago. */
function weekTotals(lines: DigestLine[]) {
  const withHistory = lines.filter((l) => l.change7dUsd != null);
  const change7dUsd = withHistory.length ? withHistory.reduce((s, l) => s + (l.change7dUsd ?? 0), 0) : null;
  const coveredNow = withHistory.reduce((s, l) => s + l.valueUsd, 0);
  const total7dAgoUsd = change7dUsd != null ? coveredNow - change7dUsd : null;
  const change7dPct = change7dUsd != null && total7dAgoUsd ? (change7dUsd / total7dAgoUsd) * 100 : null;
  return { withHistory, change7dUsd, total7dAgoUsd, change7dPct };
}

/**
 * Only the wallet's 7-day change in percent, for KarmaSplit. No safety checks, and no balances leave this function.
 * `partial` is true when CoinGecko failed for part of it (such an answer is never cached).
 */
export async function walletWeekPct(wallet: string): Promise<{ pct: number | null; partial: boolean }> {
  const { tokens, lines } = await pricedHoldings(wallet);
  const failed = await addWeekPrices(lines, tokens);
  const pct = weekTotals(lines).change7dPct;
  return { pct: pct != null && Number.isFinite(pct) ? Math.round(pct * 10) / 10 : null, partial: failed > 0 };
}

export async function buildDigest(wallet: string, piggy?: PiggyGoal | null): Promise<Digest> {
  const { tokens, priced, lines, unpricedCount } = await pricedHoldings(wallet);
  // Weekly change from the hourly candles of each token's top pool.
  const failedPrices = await addWeekPrices(lines, tokens);

  // Safety re-check on every non-major holding we show. Anything left unchecked counts as unknown risk in the grade.
  const warnings: Digest["warnings"] = [];
  const toCheck = lines.filter((l) => !MAJORS.has(l.mint));
  let failedChecks = 0;
  await Promise.all(
    toCheck.map(async (l) => {
      try {
        const r = await checkToken(l.mint);
        const firstBad = r.checks.find((c) => c.status === "bad") ?? r.checks.find((c) => c.status === "warn");
        l.risk = { verdict: r.verdict, reason: firstBad?.explain ?? "" };
        if (r.verdict === "high-risk") warnings.push({ symbol: l.symbol, mint: l.mint, verdict: r.verdict, reason: firstBad?.explain ?? "" });
      } catch {
        l.risk = null;
        failedChecks++;
      }
    }),
  );

  const totalUsd = priced.reduce((s, l) => s + l.valueUsd, 0);
  const { withHistory, change7dUsd, total7dAgoUsd, change7dPct } = weekTotals(lines);

  const movers = [...withHistory].sort((a, b) => (b.change7dUsd ?? 0) - (a.change7dUsd ?? 0));
  const bestMover = movers[0] && (movers[0].change7dUsd ?? 0) > 0 ? movers[0] : null;
  const last = movers[movers.length - 1];
  const worstMover = last && (last.change7dUsd ?? 0) < 0 ? last : null;

  let piggyOut: Digest["piggy"] = null;
  if (piggy) {
    const held = priced.find((l) => l.mint === piggy.mint);
    const savedUsd = held?.valueUsd ?? 0;
    piggyOut = { goal: piggy, savedUsd, progressPct: piggy.targetUsd > 0 ? Math.min(100, (savedUsd / piggy.targetUsd) * 100) : 0 };
  }

  const health = walletHealth({
    holdings: priced.map((l) => ({
      valueUsd: l.valueUsd,
      isStableOrMajor: MAJORS.has(l.mint),
      verdict: (l.risk?.verdict as any) ?? null,
    })),
    unpricedCount,
  });

  const summary: string[] = [];
  summary.push(`Your wallet is worth about ${usd(totalUsd)} right now. Health grade: ${health.grade} (${health.score}/100).`);
  if (change7dUsd != null && change7dPct != null) {
    const dir = change7dUsd >= 0 ? "up" : "down";
    summary.push(
      `If you held the same tokens all week, they are ${dir} ${usd(Math.abs(change7dUsd))} (${change7dPct >= 0 ? "+" : ""}${change7dPct.toFixed(1)}%) compared to 7 days ago.`,
    );
  }
  if (bestMover) summary.push(`Biggest help: ${bestMover.symbol} (+${usd(bestMover.change7dUsd)}, ${bestMover.change7dPct!.toFixed(1)}%).`);
  if (worstMover) summary.push(`Biggest drag: ${worstMover.symbol} (-${usd(Math.abs(worstMover.change7dUsd!))}, ${worstMover.change7dPct!.toFixed(1)}%).`);
  for (const w of warnings) summary.push(`Warning: ${w.symbol} looks high-risk. ${w.reason}`);
  if (piggyOut) summary.push(`Piggy bank "${piggyOut.goal.name}": ${usd(piggyOut.savedUsd)} of ${usd(piggyOut.goal.targetUsd)} (${piggyOut.progressPct.toFixed(0)}%).`);
  if (failedChecks) summary.push(`We could not safety-check ${failedChecks} token(s) this time because CoinGecko did not answer. They count as unknown risk in your grade.`);
  if (failedPrices) summary.push(`We could not get last week's price for ${failedPrices} token(s) this time, so the weekly change leaves them out.`);
  if (unpricedCount) summary.push(`${unpricedCount} token(s) in your wallet have no market price (often airdrops or spam). Be careful interacting with them.`);

  return {
    wallet,
    totalUsd,
    total7dAgoUsd,
    change7dUsd,
    change7dPct,
    lines,
    unpricedCount,
    bestMover,
    worstMover,
    warnings,
    piggy: piggyOut,
    health,
    summary,
    generatedAt: new Date().toISOString(),
    source: "CoinGecko",
    partial: failedChecks > 0 || failedPrices > 0,
  };
}
