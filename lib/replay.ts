import "server-only";
import { getPoolHourlyOhlcv, getTokenInfo, getTokenMarket, tokenIdToAddress } from "./coingecko";
import { replay, type ReplayResult } from "./replay-core";

export type ReplayReport = ReplayResult & {
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  pool: { address: string; name: string; createdAt: string | null };
  priceNow: number | null;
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
  const candles = await getPoolHourlyOhlcv(pool.address, mint, fromTs, 2000);
  if (!candles.length) throw Object.assign(new Error("CoinGecko has no price history for this token's pool."), { status: 404 });
  const n = (v: unknown) => (v == null || v === "" ? null : Number(v));
  const result = replay(candles, pool.pool_created_at, {
    mintAuthority: info.mint_authority,
    freezeAuthority: info.freeze_authority,
    isHoneypot: info.is_honeypot,
    developerHoldingPct: n(info.developer_holding_percentage),
  });

  // Keep the payload small for the chart: at most ~400 points.
  const step = Math.max(1, Math.ceil(result.points.length / 400));
  const points = result.points.filter((_, i) => i % step === 0 || i === result.points.length - 1);

  return {
    ...result,
    points,
    address: mint,
    symbol: market.token.symbol,
    name: market.token.name,
    image: info.image_url ?? null,
    pool: { address: pool.address, name: pool.name, createdAt: pool.pool_created_at },
    priceNow: n(market.token.price_usd),
    source: "CoinGecko",
  };
}
