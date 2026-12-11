// Thin, typed client for the CoinGecko API (onchain / GeckoTerminal endpoints + simple price).
// The API key only ever lives on the server: this module must never be imported by client components.
import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

const PLAN = (process.env.COINGECKO_PLAN || "pro").toLowerCase();
const BASE =
  PLAN === "demo" ? "https://api.coingecko.com/api/v3" : "https://pro-api.coingecko.com/api/v3";
const KEY_HEADER = PLAN === "demo" ? "x-cg-demo-api-key" : "x-cg-pro-api-key";

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The hourly calls run marks itself as a background job. There, every request is made once with no time limit, as
 * before: the run has its own retries and 300 seconds, and extra attempts would only multiply the load on a rate-limited
 * API and slow the run down.
 */
const background = new AsyncLocalStorage<true>();
export function asBackgroundJob<T>(fn: () => Promise<T>): Promise<T> {
  return background.run(true, fn);
}
/** Below the browser's own 30s limit, so a slow answer still reaches the page as a clear message. */
const PAGE_TIMEOUT_MS = 25_000;

/**
 * GET one CoinGecko path. Responses are cached by Next (per URL, `revalidateSeconds`), so many people checking the same
 * token cost one API call. For people using the app, a rate limit (429) or a CoinGecko error (5xx) is retried twice
 * with backoff; a slow answer is waited for (up to 25s), not retried.
 */
async function cg<T>(path: string, revalidateSeconds = 60): Promise<T> {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new CoinGeckoError("COINGECKO_API_KEY is not set", 500);
  const bg = background.getStore() === true;
  let status = 0;
  for (let attempt = 0; attempt < (bg ? 1 : 3); attempt++) {
    if (attempt) await sleep(attempt * (status === 429 ? 1200 : 600) + Math.random() * 300);
    let res: Response;
    try {
      res = await fetch(`${BASE}${path}`, {
        headers: { [KEY_HEADER]: key, accept: "application/json" },
        next: { revalidate: revalidateSeconds },
        ...(bg ? {} : { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) }),
      });
    } catch {
      status = 504; // no answer in time or no connection: retrying would only make the person wait twice as long
      break;
    }
    if (res.ok) return (await res.json()) as T;
    status = res.status;
    if (!RETRY_STATUS.has(status)) break;
  }
  // Keep the upstream body out of the message: these messages can reach the page.
  throw new CoinGeckoError(
    status === 404
      ? "CoinGecko has no data for this token."
      : status === 429
        ? "Lots of people are checking tokens right now. Please try again in a minute."
        : "CoinGecko didn't answer in time. Please try again.",
    status,
  );
}

/**
 * Every address that goes into a URL path must be a plain base58 Solana address. This stops path tricks such as
 * "../../search" from reaching other CoinGecko endpoints with the server's key.
 */
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export function safeAddress(a: string): string {
  const s = String(a ?? "").trim().replace(/^solana_/, "");
  if (!BASE58.test(s)) throw new CoinGeckoError("Not a valid Solana address", 400);
  return s;
}

// ---------- Types (only the fields we use) ----------

export type TokenInfo = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  image_url: string | null;
  coingecko_coin_id: string | null;
  gt_score: number | null;
  gt_score_details?: Record<string, number> | null;
  gt_verified?: boolean;
  holders?: {
    count: number | null;
    distribution_percentage?: Record<string, string | null> | null;
    last_updated?: string | null;
  } | null;
  mint_authority?: string | null;
  freeze_authority?: string | null;
  is_honeypot?: boolean | "unknown" | null;
  developer_address?: string | null;
  developer_holding_percentage?: string | null;
  launchpad_details?: {
    graduation_percentage: number | null;
    completed: boolean | null;
  } | null;
  websites?: string[];
  twitter_handle?: string | null;
};

export type TokenMarket = {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  image_url: string | null;
  coingecko_coin_id: string | null;
  price_usd: string | null;
  fdv_usd: string | null;
  market_cap_usd: string | null;
  total_reserve_in_usd: string | null;
  volume_usd: { h24: string | null };
  last_trade_timestamp?: string | number | null;
};

export type Pool = {
  id: string;
  address: string;
  name: string;
  pool_created_at: string | null;
  reserve_in_usd: string | null;
  base_token_price_usd: string | null;
  quote_token_price_usd: string | null;
  price_change_percentage: Record<string, string | null>;
  volume_usd: Record<string, string | null>;
  transactions: Record<string, { buys: number; sells: number; buyers?: number | null; sellers?: number | null }>;
  base_token_id: string;
  quote_token_id: string;
  dex: string;
};

type JsonApiItem<A> = { id: string; type: string; attributes: A; relationships?: any };

function toPool(item: JsonApiItem<any>): Pool {
  return {
    id: item.id,
    ...item.attributes,
    base_token_id: item.relationships?.base_token?.data?.id ?? "",
    quote_token_id: item.relationships?.quote_token?.data?.id ?? "",
    dex: item.relationships?.dex?.data?.id ?? "",
  };
}

// ---------- Endpoints ----------

/** Security + holder info for one token: /onchain/networks/solana/tokens/{address}/info */
export async function getTokenInfo(address: string): Promise<TokenInfo> {
  const r = await cg<{ data: JsonApiItem<TokenInfo> }>(
    `/onchain/networks/solana/tokens/${safeAddress(address)}/info`,
    300,
  );
  return r.data.attributes;
}

/** Market data + top pools for one token: /onchain/networks/solana/tokens/{address}?include=top_pools */
export async function getTokenMarket(address: string): Promise<{ token: TokenMarket; pools: Pool[] }> {
  const r = await cg<{ data: JsonApiItem<TokenMarket>; included?: JsonApiItem<any>[] }>(
    `/onchain/networks/solana/tokens/${safeAddress(address)}?include=top_pools`,
  );
  return { token: r.data.attributes, pools: (r.included ?? []).filter((i) => i.type === "pool").map(toPool) };
}

/** Market data for up to 30 tokens in one call: /onchain/networks/solana/tokens/multi/{addresses} */
export async function getTokensMulti(
  addresses: string[],
): Promise<{ tokens: Map<string, TokenMarket>; pools: Map<string, Pool> }> {
  const tokens = new Map<string, TokenMarket>();
  const pools = new Map<string, Pool>();
  for (let i = 0; i < addresses.length; i += 30) {
    const chunk = addresses.slice(i, i + 30).map(safeAddress);
    const r = await cg<{ data: JsonApiItem<TokenMarket>[]; included?: JsonApiItem<any>[] }>(
      `/onchain/networks/solana/tokens/multi/${chunk.join(",")}?include=top_pools`,
    );
    for (const t of r.data) tokens.set(t.attributes.address, { ...t.attributes, _topPoolIds: t.relationships?.top_pools?.data?.map((p: any) => p.id) ?? [] } as any);
    for (const p of r.included ?? []) if (p.type === "pool") pools.set(p.id, toPool(p));
  }
  return { tokens, pools };
}

export type Candle = [number, number, number, number, number, number];

/**
 * Recent OHLCV for a pool, priced in USD for the given token, newest first:
 * /onchain/networks/solana/pools/{pool}/ohlcv/{hour|day}?token={address}
 * Candles are only returned for periods with trades, so callers must select by timestamp, never by index.
 */
export async function getPoolOhlcv(
  poolAddress: string,
  tokenAddress: string,
  timeframe: "hour" | "day",
  limit: number,
  revalidateSeconds = 900,
  /** Unix seconds: only candles before this time (so a window in the past can be fetched at any later time). */
  beforeTimestamp?: number,
): Promise<Candle[]> {
  const qs = new URLSearchParams({ aggregate: "1", limit: String(Math.max(1, Math.min(1000, Math.floor(limit)))), currency: "usd", token: safeAddress(tokenAddress) });
  if (beforeTimestamp != null) qs.set("before_timestamp", String(Math.floor(beforeTimestamp)));
  const r = await cg<{ data: { attributes: { ohlcv_list: Candle[] } } }>(
    `/onchain/networks/solana/pools/${safeAddress(poolAddress)}/ohlcv/${timeframe}?${qs}`,
    revalidateSeconds,
  );
  return r.data.attributes.ohlcv_list;
}

/**
 * Hourly OHLCV for a pool (USD, for the given token), oldest first, starting at `fromTs` (unix seconds,
 * usually the pool creation time) and walking forward in 1000-hour windows, so old rugs are covered too.
 */
export async function getPoolHourlyOhlcv(
  poolAddress: string,
  tokenAddress: string,
  fromTs: number,
  maxCandles = 3000,
): Promise<{ candles: Candle[]; truncated: boolean }> {
  const byTs = new Map<number, [number, number, number, number, number, number]>();
  const now = Math.floor(Date.now() / 1000);
  let reachedNow = false;
  // At most 12 requests (about 500 days), so one replay can't burn the API quota.
  for (let end = fromTs + 1000 * 3600, calls = 0; byTs.size < maxCandles && calls < 12; end += 1000 * 3600, calls++) {
    const before = Math.min(end, now);
    const qs = new URLSearchParams({
      aggregate: "1", limit: "1000", currency: "usd", token: safeAddress(tokenAddress), before_timestamp: String(before),
    });
    const r = await cg<{ data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } } }>(
      `/onchain/networks/solana/pools/${safeAddress(poolAddress)}/ohlcv/hour?${qs}`,
      900,
    );
    for (const c of r.data.attributes.ohlcv_list) if (c[0] >= fromTs - 3600) byTs.set(c[0], c);
    if (before >= now) {
      reachedNow = true;
      break;
    }
  }
  const all = [...byTs.values()].sort((a, b) => a[0] - b[0]);
  // Tell the caller when history was cut, so the page never claims "no crash" for hours it did not see.
  const truncated = !reachedNow || all.length > maxCandles;
  return { candles: all.slice(0, maxCandles), truncated };
}

/**
 * Find the Solana mint of a listed CoinGecko coin by symbol or name:
 * /search?query=… (ranked by market cap) then /coins/{id} for its Solana contract address.
 */
export async function findListedSolanaMint(query: string): Promise<string | null> {
  const s = await cg<{ coins: { id: string; symbol: string; name: string; market_cap_rank: number | null }[] }>(
    `/search?query=${encodeURIComponent(query)}`,
    3600,
  );
  const q = query.toLowerCase();
  const candidates = s.coins
    .filter((c) => c.symbol.toLowerCase() === q || c.name.toLowerCase() === q)
    .slice(0, 3);
  for (const c of candidates) {
    const coin = await cg<{ platforms?: Record<string, string>; detail_platforms?: Record<string, { contract_address?: string }> }>(
      `/coins/${encodeURIComponent(c.id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
      3600,
    );
    const addr = coin.detail_platforms?.solana?.contract_address || coin.platforms?.solana;
    if (addr) return addr;
  }
  return null;
}

/** Search Solana pools by name/symbol: /onchain/search/pools?query=...&network=solana */
export async function searchSolanaPools(query: string): Promise<Pool[]> {
  const r = await cg<{ data: JsonApiItem<any>[] }>(
    `/onchain/search/pools?query=${encodeURIComponent(query)}&network=solana`,
    300,
  );
  return r.data.map(toPool);
}

/**
 * Newest Solana pools (created in the last 48h), 20 per page, with their base tokens:
 * /onchain/networks/solana/new_pools?include=base_token&page=N
 */
export async function getNewSolanaPools(page = 1): Promise<{ pools: Pool[]; tokens: Map<string, { address: string; name: string; symbol: string; image_url: string | null }> }> {
  const r = await cg<{ data: JsonApiItem<any>[]; included?: JsonApiItem<any>[] }>(
    `/onchain/networks/solana/new_pools?include=base_token&page=${Math.max(1, Math.min(10, Math.floor(page)))}`,
    0,
  );
  const tokens = new Map<string, any>();
  for (const t of r.included ?? []) if (t.type === "token") tokens.set(t.id, t.attributes);
  return { pools: r.data.map(toPool), tokens };
}

/** Trending Solana pools over the last 24h (20 per page): /onchain/networks/solana/trending_pools */
export async function getTrendingSolanaPools(page = 1): Promise<{ pools: Pool[]; tokens: Map<string, { address: string; name: string; symbol: string; image_url: string | null }> }> {
  const r = await cg<{ data: JsonApiItem<any>[]; included?: JsonApiItem<any>[] }>(
    `/onchain/networks/solana/trending_pools?include=base_token&duration=24h&page=${Math.max(1, Math.min(10, Math.floor(page)))}`,
    0,
  );
  const tokens = new Map<string, any>();
  for (const t of r.included ?? []) if (t.type === "token") tokens.set(t.id, t.attributes);
  return { pools: r.data.map(toPool), tokens };
}

/** Top Solana pools by 24h volume (20 per page): /onchain/networks/solana/pools. Established, actively traded tokens. */
export async function getTopSolanaPools(page = 1): Promise<{ pools: Pool[]; tokens: Map<string, { address: string; name: string; symbol: string; image_url: string | null }> }> {
  const r = await cg<{ data: JsonApiItem<any>[]; included?: JsonApiItem<any>[] }>(
    `/onchain/networks/solana/pools?include=base_token&sort=h24_volume_usd_desc&page=${Math.max(1, Math.min(10, Math.floor(page)))}`,
    0,
  );
  const tokens = new Map<string, any>();
  for (const t of r.included ?? []) if (t.type === "token") tokens.set(t.id, t.attributes);
  return { pools: r.data.map(toPool), tokens };
}

/**
 * Established Solana pools from the Megafilter (/onchain/pools/megafilter, paid plans): pools at least `minAgeHours`
 * old with real liquidity, most-traded first (20 per page). Gives a much longer list of live, established tokens than
 * trending + top-volume alone, so the hourly record keeps a mix of established tokens all day.
 */
export async function getEstablishedSolanaPools(page = 1, minAgeHours = 72, minLiquidityUsd = 50_000): Promise<{ pools: Pool[]; tokens: Map<string, { address: string; name: string; symbol: string; image_url: string | null }> }> {
  const q = new URLSearchParams({
    networks: "solana",
    include: "base_token,dex",
    sort: "h24_tx_count_desc",
    pool_created_hour_min: String(minAgeHours),
    reserve_in_usd_min: String(minLiquidityUsd),
    fdv_usd_max: "2000000000",
    page: String(Math.max(1, Math.min(10, Math.floor(page)))),
  });
  const r = await cg<{ data: JsonApiItem<any>[]; included?: JsonApiItem<any>[] }>(`/onchain/pools/megafilter?${q}`, 0);
  const tokens = new Map<string, any>();
  for (const t of r.included ?? []) if (t.type === "token") tokens.set(t.id, t.attributes);
  return { pools: r.data.map(toPool), tokens };
}

export function tokenIdToAddress(id: string): string {
  return id.replace(/^solana_/, "");
}

/**
 * How many VND one USDC is worth right now: /simple/price?ids=usd-coin&vs_currencies=vnd (cached 5 minutes).
 * KarmaSplit freezes each bill at this rate. Throws when CoinGecko gives no usable number.
 */
export async function getUsdcVndRate(): Promise<{ vndPerUsdc: number; at: string }> {
  const r = await cg<Record<string, { vnd?: number; last_updated_at?: number }>>(
    "/simple/price?ids=usd-coin&vs_currencies=vnd&include_last_updated_at=true",
    300,
  );
  const v = Number(r?.["usd-coin"]?.vnd);
  if (!Number.isFinite(v) || v <= 0) throw new CoinGeckoError("CoinGecko didn't return a VND rate. Please try again.", 502);
  const t = Number(r["usd-coin"]?.last_updated_at);
  return { vndPerUsdc: v, at: new Date(Number.isFinite(t) && t > 0 ? t * 1000 : Date.now()).toISOString() };
}

/**
 * A listed coin's USD price at a moment in the past, from /coins/{id}/market_chart/range (a 6-hour window around it,
 * which CoinGecko serves in 5-minute steps). Returns the last price at or before the moment, or null if none.
 */
export async function getCoinPriceAt(coinId: string, atSec: number): Promise<number | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(coinId)) return null;
  const from = Math.floor(atSec - 3 * 3600);
  const to = Math.floor(atSec + 3 * 3600);
  const r = await cg<{ prices?: [number, number][] }>(
    `/coins/${coinId}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`,
    1800,
  );
  const before = (r.prices ?? []).filter(([t, p]) => t <= atSec * 1000 && Number.isFinite(p) && p > 0);
  return before.length ? before[before.length - 1][1] : null;
}
