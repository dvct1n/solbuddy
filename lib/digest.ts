import "server-only";
import { getCoinPriceAt, getPoolOhlcv, getTokenMarket, getTokensMulti, type TokenMarket } from "./coingecko";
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

/** The wallet's priced holdings (largest first) and the top `maxLines` lines worth $0.50 or more, from Solana + CoinGecko. */
async function pricedHoldings(wallet: string, maxLines = MAX_LINES) {
  const { holdings, partial: holdingsPartial } = await getWalletHoldings(wallet);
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
  const lines = priced.filter((l) => l.valueUsd >= 0.5).slice(0, maxLines);
  return { tokens, priced, lines, unpricedCount, holdingsPartial };
}

/** Fill in each line's price 7 days ago (from its top pool's hourly candles). Returns how many lookups failed. */
async function addWeekPrices(lines: DigestLine[], tokens: Map<string, TokenMarket>): Promise<number> {
  let failedPrices = 0;
  await Promise.all(
    lines.map(async (l) => {
      // The top pool can be younger than a week (a new high-volume pool): then try the next ones.
      const poolIds: string[] = ((tokens.get(l.mint) as any)?._topPoolIds ?? []).slice(0, 3);
      let p7: number | null | "failed" = null;
      let failed = false;
      for (const poolId of poolIds.length ? poolIds : [undefined as unknown as string]) {
        const r = await sevenDayAgoPrice(l.mint, poolId, Math.floor(Date.now() / 1000));
        if (r === "failed") failed = true;
        else if (r != null) {
          p7 = r;
          break;
        }
      }
      // No answer from those pools (it happened for SOL and USDC): for a listed coin, use CoinGecko's own price history.
      const coinId = (tokens.get(l.mint) as TokenMarket | undefined)?.coingecko_coin_id;
      if (p7 == null && coinId) {
        try {
          p7 = await getCoinPriceAt(coinId, Math.floor(Date.now() / 1000) - 7 * 86_400);
          if (p7 != null) failed = false;
        } catch {
          failed = true;
        }
      }
      // Still nothing: ask for the token's pools and use the deepest ones that are older than a week.
      if (p7 == null && !failed) {
        try {
          const weekAgo = Date.now() - 7 * 86_400_000 - 3_600_000;
          const { pools } = await getTokenMarket(l.mint);
          const old = pools
            .filter((p) => p.pool_created_at && Date.parse(p.pool_created_at) < weekAgo && !poolIds.includes(p.id))
            .sort((a, b) => Number(b.reserve_in_usd ?? 0) - Number(a.reserve_in_usd ?? 0))
            .slice(0, 2);
          for (const pool of old) {
            const r = await sevenDayAgoPrice(l.mint, pool.id, Math.floor(Date.now() / 1000));
            if (r === "failed") failed = true;
            else if (r != null) {
              p7 = r;
              break;
            }
          }
        } catch {
          failed = true;
        }
      }
      if (p7 == null && failed) p7 = "failed";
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

/** KarmaSplit prices up to this many of a wallet's largest tokens (one CoinGecko candle call each). */
const WEEK_MAX_LINES = 20;
/** The tokens with a 7-day price must hold at least this share of the wallet's value, or the % doesn't describe it. */
export const WEEK_MIN_COVERAGE = 0.8;

/**
 * Only the wallet's 7-day change in percent, for KarmaSplit. No safety checks, and no balances leave this function.
 * - `partial`: something could not be read (Token-2022 accounts, or a CoinGecko price), so the % may be wrong.
 * - `coverage`: the share of the wallet's value (tokens worth $0.50+) that the % is based on. Tokens without a price
 *   7 days ago (too new) or beyond the largest 20 are not in it.
 * Such answers are never cached, and with karma on a bill refuses them.
 */
export async function walletWeekPct(wallet: string): Promise<{ pct: number | null; partial: boolean; coverage: number }> {
  const { tokens, priced, lines, holdingsPartial } = await pricedHoldings(wallet, WEEK_MAX_LINES);
  const failed = await addWeekPrices(lines, tokens);
  const { withHistory, change7dPct } = weekTotals(lines);
  const total = priced.filter((l) => l.valueUsd >= 0.5).reduce((s, l) => s + l.valueUsd, 0);
  const covered = withHistory.reduce((s, l) => s + l.valueUsd, 0);
  return {
    pct: change7dPct != null && Number.isFinite(change7dPct) ? Math.round(change7dPct * 10) / 10 : null,
    partial: holdingsPartial || failed > 0,
    coverage: total > 0 ? covered / total : 1,
  };
}

export async function buildDigest(wallet: string, piggy?: PiggyGoal | null): Promise<Digest> {
  const { tokens, priced, lines, unpricedCount, holdingsPartial } = await pricedHoldings(wallet);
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
  if (holdingsPartial) summary.push("We could not read this wallet's Token-2022 tokens this time, so some holdings may be missing.");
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
    partial: failedChecks > 0 || failedPrices > 0 || holdingsPartial,
  };
}
