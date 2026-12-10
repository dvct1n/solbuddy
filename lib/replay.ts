import "server-only";
import { getPoolHourlyOhlcv, getTokenInfo, getTokenMarket, tokenIdToAddress } from "./coingecko";
import { replay, type ReplayResult } from "./replay-core";
import { isStablecoinOrMajor } from "./safety";

export type ReplayReport = ReplayResult & {
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  pool: { address: string; name: string; createdAt: string | null };
  priceNow: number | null;
  /** History covered by the replay, and whether it stops before today. */
  coverage: { from: number; to: number; truncated: boolean };
  source: "CoinGecko";
};

export async function replayToken(mint: string): Promise<ReplayReport> {
  const [info, market] = await Promise.all([getTokenInfo(mint), getTokenMarket(mint)]);
  const own = market.pools.filter((p) => tokenIdToAddress(p.base_token_id) === mint);
  const pools = own.length ? own : market.pools;
  // The oldest pool holds the full history, including the run-up before any crash.
  const pool = [...pools].sort((a, b) => (a.pool_created_at ?? "").localeCompare(b.pool_created_at ?? ""))[0];
  if (!pool) throw Object.assign(new Error("No trading pool found for this token."), { status: 404 });

  const fromTs = pool.pool_created_at ? Math.floor(Date.parse(pool.pool_created_at) / 1000) : Math.floor(Date.now() / 1000) - 1000 * 3600;
  const { candles, truncated } = await getPoolHourlyOhlcv(pool.address, mint, fromTs);
  if (!candles.length) throw Object.assign(new Error("CoinGecko has no price history for this token's pool."), { status: 404 });
  const n = (v: unknown) => (v == null || v === "" ? null : Number(v));
  const result = replay(candles, pool.pool_created_at, {
    mintAuthority: info.mint_authority,
    freezeAuthority: info.freeze_authority,
    isHoneypot: info.is_honeypot,
    developerHoldingPct: n(info.developer_holding_percentage),
    // Same issuer/major rule as the live check, so e.g. USDC's mint authority is not treated as a scam signal.
    isStablecoinOrMajor: isStablecoinOrMajor(mint, info, market.token),
  });

  // Zoom the chart on the story: from launch to a while after the crash (at least 2 days).
  let pts = result.points;
  if (result.crash && pts.length) {
    const start = pts[0].t;
    const end = result.crash.t + Math.max(48 * 3600, 2 * (result.crash.t - start));
    pts = pts.filter((p) => p.t <= end);
  }
  // Keep the payload small: at most ~400 points.
  const step = Math.max(1, Math.ceil(pts.length / 400));
  const points = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);

  return {
    ...result,
    points,
    address: mint,
    symbol: market.token.symbol,
    name: market.token.name,
    image: info.image_url ?? null,
    pool: { address: pool.address, name: pool.name, createdAt: pool.pool_created_at },
    priceNow: n(market.token.price_usd),
    coverage: { from: candles[0][0], to: candles[candles.length - 1][0], truncated },
    source: "CoinGecko",
  };
}
