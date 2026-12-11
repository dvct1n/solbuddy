import "server-only";
import { findListedSolanaMint, getPoolOhlcv, getTokenInfo, getTokenMarket, searchSolanaPools, tokenIdToAddress, type Pool, type TokenInfo, type TokenMarket } from "./coingecko";
import { LAUNCH_MAX_AGE_HOURS, launchScore, scoreToken, verdictHeadline, type Check, type Verdict } from "./scoring";
import { MAJORS, SOL_MINT, USDC_MINT, isLikelyMint } from "./constants";
import { rugOdds, type RugOdds } from "./calls";

export type SafetyReport = {
  address: string;
  name: string;
  symbol: string;
  image: string | null;
  coingeckoId: string | null;
  priceUsd: number | null;
  marketCapUsd: number | null;
  fdvUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  holderCount: number | null;
  topPool: { address: string; name: string; dex: string; createdAt: string | null } | null;
  score: number;
  verdict: Verdict;
  headline: string;
  checks: Check[];
  /** For brand-new tokens: how often new tokens with a similar score crashed within 24h in SolBuddy's own graded calls. */
  rugOdds: RugOdds | null;
  /** For tokens whose oldest pool is under 72h old: launch score (0-100), how the launch compares with other new tokens. */
  launch: number | null;
  fetchedAt: string;
  source: "CoinGecko";
};

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Resolve "JUP" or a mint address to a mint address using CoinGecko onchain search. */
export async function resolveMint(query: string): Promise<string | null> {
  return (await resolveMintDetailed(query)).mint;
}

/**
 * Like resolveMint, and says whether the answer is a fallback guess: when CoinGecko's coin search failed, the token is
 * picked from pool names, which a look-alike can win. Such an answer must not be cached for everyone.
 */
export async function resolveMintDetailed(query: string): Promise<{ mint: string | null; guessed: boolean }> {
  const q = query.trim();
  if (isLikelyMint(q)) return { mint: q, guessed: false };
  const sym = q.replace(/^\$/, "").toUpperCase();
  if (sym === "SOL") return { mint: SOL_MINT, guessed: false };
  if (sym === "USDC") return { mint: USDC_MINT, guessed: false };
  // 1) A coin listed on CoinGecko with this symbol: avoids look-alike scam tokens with the same ticker.
  let searchFailed = false;
  const listed = await findListedSolanaMint(q.replace(/^\$/, "")).catch(() => {
    searchFailed = true;
    return null;
  });
  if (listed) return { mint: listed, guessed: false };
  // 2) Otherwise the most liquid Solana pool whose name starts with the symbol, e.g. "JUP / SOL".
  const pools = await searchSolanaPools(q);
  const sorted = [...pools].sort((a, b) => (num(b.reserve_in_usd) ?? 0) - (num(a.reserve_in_usd) ?? 0));
  const match = sorted.find((p) => p.name.toUpperCase().startsWith(`${sym} /`)) ?? sorted[0];
  return { mint: match ? tokenIdToAddress(match.base_token_id) : null, guessed: searchFailed };
}

/**
 * Tokens where a central issuer or big custodial holders are expected: SOL/USDC/USDT, large-cap coins listed on
 * CoinGecko (often bridged, e.g. RENDER via Wormhole), and stablecoin / liquid staking / bridged / wrapped categories.
 * Shared by the live check and Rug Replay so both use the same rules.
 */
export function isStablecoinOrMajor(mint: string, info: TokenInfo, token: TokenMarket): boolean {
  const cats = ((info as any).categories ?? []).join(" ").toLowerCase();
  const largeCapListed = Boolean(info.coingecko_coin_id) && (num(token.market_cap_usd) ?? 0) > 100_000_000;
  return MAJORS.has(mint) || largeCapListed || /stablecoin|liquid staking|bridged|wrapped/.test(cats);
}

/**
 * 24h price change for a token that only appears as the quote token of its pools. A pool's
 * price_change_percentage is for the base token, so we use this token's own hourly candles instead.
 */
async function quoteTokenChange24h(pool: Pool, mint: string, priceNow: number | null): Promise<number | null> {
  if (priceNow == null) return null;
  try {
    const candles = await getPoolOhlcv(pool.address, mint, "hour", 48, 600); // newest first
    const target = Date.now() / 1000 - 86_400;
    // The last candle that closed at or before 24h ago. Missing hours had no trades, so the price stayed there.
    const ref = candles.find((c) => c[0] + 3600 <= target);
    return ref && ref[4] > 0 ? ((priceNow - ref[4]) / ref[4]) * 100 : null;
  } catch {
    return null;
  }
}

export async function checkToken(mint: string): Promise<SafetyReport> {
  const [info, market] = await Promise.all([getTokenInfo(mint), getTokenMarket(mint)]);
  const t = market.token;

  // Pools where this token is the base token give a price change for *this* token.
  const ownPools = market.pools.filter((p) => tokenIdToAddress(p.base_token_id) === mint);
  const pools: Pool[] = ownPools.length ? ownPools : market.pools;
  const top = [...pools].sort((a, b) => (num(b.reserve_in_usd) ?? 0) - (num(a.reserve_in_usd) ?? 0))[0] ?? null;
  const oldest = market.pools
    .map((p) => p.pool_created_at)
    .filter((d): d is string => !!d)
    .sort()[0] ?? null;

  const top10 = num(info.holders?.distribution_percentage?.top_10);
  const isMajor = isStablecoinOrMajor(mint, info, t);
  const priceChange24hPct = !top
    ? null
    : ownPools.length
      ? num(top.price_change_percentage?.h24)
      : await quoteTokenChange24h(top, mint, num(t.price_usd));

  const { score, verdict, checks, unverified } = scoreToken({
    liquidityUsd: num(t.total_reserve_in_usd),
    volume24hUsd: num(t.volume_usd?.h24),
    oldestPoolCreatedAt: oldest,
    priceChange24hPct,
    top10HolderPct: top10,
    holderCount: info.holders?.count ?? null,
    mintAuthority: info.mint_authority,
    freezeAuthority: info.freeze_authority,
    isHoneypot: info.is_honeypot,
    developerHoldingPct: num(info.developer_holding_percentage),
    gtScore: num(info.gt_score),
    launchpadCompleted: info.launchpad_details ? info.launchpad_details.completed : undefined,
    isStablecoinOrMajor: isMajor,
  });
  // Only brand-new tokens are comparable with Proof-of-Call's population (tokens scored in their first hours).
  const isNew = checks.find((c) => c.id === "age")?.status === "bad";
  const odds = isNew ? await rugOdds(score).catch(() => null) : null;
  const ageMs = Date.now() - Date.parse(oldest ?? "");
  const launch = !isMajor && Number.isFinite(ageMs) && ageMs < LAUNCH_MAX_AGE_HOURS * 3_600_000
    ? launchScore({
      liquidityUsd: num(t.total_reserve_in_usd), volume24hUsd: num(t.volume_usd?.h24), priceChange24hPct, top10HolderPct: top10,
      holderCount: info.holders?.count ?? null, mintAuthority: info.mint_authority, freezeAuthority: info.freeze_authority,
      isHoneypot: info.is_honeypot, developerHoldingPct: num(info.developer_holding_percentage), gtScore: num(info.gt_score),
      launchpadCompleted: info.launchpad_details ? info.launchpad_details.completed : undefined,
    })
    : null;

  return {
    address: mint,
    name: t.name ?? info.name,
    symbol: t.symbol ?? info.symbol,
    image: info.image_url ?? t.image_url ?? null,
    coingeckoId: info.coingecko_coin_id ?? t.coingecko_coin_id ?? null,
    priceUsd: num(t.price_usd),
    marketCapUsd: num(t.market_cap_usd),
    fdvUsd: num(t.fdv_usd),
    liquidityUsd: num(t.total_reserve_in_usd),
    volume24hUsd: num(t.volume_usd?.h24),
    priceChange24hPct,
    holderCount: info.holders?.count ?? null,
    topPool: top ? { address: top.address, name: top.name, dex: top.dex, createdAt: top.pool_created_at } : null,
    score,
    verdict,
    headline: verdictHeadline(verdict, t.symbol ?? info.symbol, unverified),
    checks,
    rugOdds: odds,
    launch,
    fetchedAt: new Date().toISOString(),
    source: "CoinGecko",
  };
}
