import "server-only";
import { findListedSolanaMint, getTokenInfo, getTokenMarket, searchSolanaPools, tokenIdToAddress, type Pool } from "./coingecko";
import { scoreToken, verdictHeadline, type Check, type Verdict } from "./scoring";
import { MAJORS, SOL_MINT, USDC_MINT, isLikelyMint } from "./constants";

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
  const q = query.trim();
  if (isLikelyMint(q)) return q;
  const sym = q.replace(/^\$/, "").toUpperCase();
  if (sym === "SOL") return SOL_MINT;
  if (sym === "USDC") return USDC_MINT;
  // 1) A coin listed on CoinGecko with this symbol: avoids look-alike scam tokens with the same ticker.
  const listed = await findListedSolanaMint(q.replace(/^\$/, "")).catch(() => null);
  if (listed) return listed;
  // 2) Otherwise the most liquid Solana pool whose name starts with the symbol, e.g. "JUP / SOL".
  const pools = await searchSolanaPools(q);
  const sorted = [...pools].sort((a, b) => (num(b.reserve_in_usd) ?? 0) - (num(a.reserve_in_usd) ?? 0));
  const match = sorted.find((p) => p.name.toUpperCase().startsWith(`${sym} /`)) ?? sorted[0];
  return match ? tokenIdToAddress(match.base_token_id) : null;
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
  // CoinGecko categories tell us when a central issuer is expected (stablecoins, liquid staking, bridged assets).
  const cats = ((info as any).categories ?? []).join(" ").toLowerCase();
  // A large-cap coin listed on CoinGecko (often bridged, e.g. RENDER via Wormhole) has a known issuer behind
  // its mint/freeze authority, so those are warnings rather than scam signals.
  const largeCapListed = Boolean(info.coingecko_coin_id) && (num(t.market_cap_usd) ?? 0) > 100_000_000;
  const isMajor = MAJORS.has(mint) || largeCapListed || /stablecoin|liquid staking|bridged|wrapped/.test(cats);

  const { score, verdict, checks } = scoreToken({
    liquidityUsd: num(t.total_reserve_in_usd),
    volume24hUsd: num(t.volume_usd?.h24),
    oldestPoolCreatedAt: oldest,
    priceChange24hPct: top ? num(top.price_change_percentage?.h24) : null,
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
    priceChange24hPct: top ? num(top.price_change_percentage?.h24) : null,
    holderCount: info.holders?.count ?? null,
    topPool: top ? { address: top.address, name: top.name, dex: top.dex, createdAt: top.pool_created_at } : null,
    score,
    verdict,
    headline: verdictHeadline(verdict, t.symbol ?? info.symbol),
    checks,
    fetchedAt: new Date().toISOString(),
    source: "CoinGecko",
  };
}
