// Pure scoring logic for the pre-swap safety check. No network calls here, so it is easy to test.

export type CheckStatus = "ok" | "warn" | "bad" | "unknown";

export type Check = {
  id: string;
  title: string;
  status: CheckStatus;
  /** Plain-language explanation for a newcomer. */
  explain: string;
  /** The raw number behind the check, for people who want it. */
  value?: string;
  /** Short name of the problem when the check fails, e.g. "Low liquidity". */
  issue?: string;
  /** Penalty multiplier (default 1). Expected issuer powers on major tokens count half. */
  weight?: number;
};

const ISSUE: Record<string, string> = {
  liquidity: "Low liquidity",
  age: "Very new token",
  holders: "Owned by a few wallets",
  mint: "Creator can print tokens",
  freeze: "Creator can freeze tokens",
  honeypot: "Honeypot",
  dev: "Creator holds a lot",
  volatility: "Wild price swings",
  activity: "Thin trading",
  launchpad: "Still on launchpad",
  gtscore: "Low GeckoTerminal score",
};

export type Verdict = "looks-ok" | "be-careful" | "high-risk";

export type ScoreInput = {
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  oldestPoolCreatedAt: string | null;
  priceChange24hPct: number | null;
  top10HolderPct: number | null;
  holderCount: number | null;
  mintAuthority: string | null | undefined;
  freezeAuthority: string | null | undefined;
  isHoneypot: boolean | "unknown" | null | undefined;
  developerHoldingPct: number | null;
  gtScore: number | null;
  launchpadCompleted: boolean | null | undefined;
  isStablecoinOrMajor?: boolean;
  /** Checks to leave out entirely, e.g. in Rug Replay for data that has no history. */
  skipChecks?: string[];
  now?: Date;
};

export type ScoreResult = {
  score: number;
  verdict: Verdict;
  checks: Check[];
  /** True when the key scam checks (mint, freeze, honeypot) could not run, so "looks OK" is not claimed. */
  unverified: boolean;
};

const PENALTY: Record<CheckStatus, number> = { ok: 0, unknown: 4, warn: 12, bad: 35 };

export function usd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "n/a";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

function ageDays(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return (now.getTime() - t) / 86_400_000;
}

function isYes(v: string | null | undefined): boolean | null {
  if (v == null) return null;
  const s = String(v).toLowerCase();
  if (s === "no" || s === "false" || s === "none" || s === "") return false;
  return true; // "yes" or an address
}

export function scoreToken(input: ScoreInput): ScoreResult {
  const now = input.now ?? new Date();
  const checks: Check[] = [];
  // Long-lived, deeply liquid tokens: big holders are usually treasuries/exchanges and an active mint is usually
  // an issuer (stablecoins, bridged or staked assets). We still warn, but don't treat it as a scam signal.
  const poolAge = ageDays(input.oldestPoolCreatedAt, now);
  const established = (poolAge ?? 0) > 180 && (input.liquidityUsd ?? 0) > 1_000_000;
  const trusted = Boolean(input.isStablecoinOrMajor) || established;

  // 1. Liquidity: how much money sits in the pools. Low liquidity = big price impact, easy to rug.
  {
    const l = input.liquidityUsd;
    checks.push({
      id: "liquidity",
      title: "Enough money in the pool",
      value: usd(l),
      status: l == null ? "unknown" : l < 10_000 ? "bad" : l < 100_000 ? "warn" : "ok",
      explain:
        l == null
          ? "We could not find how much money is in this token's trading pools."
          : l < 10_000
            ? "Very little money backs this token. Even a small sale can crash the price, and you may not be able to sell."
            : l < 100_000
              ? "The pool is fairly small. Large buys or sells will move the price a lot."
              : "There is a healthy amount of money in the pools, so buying and selling should be smooth.",
    });
  }

  // 2. Pool age: brand-new pools are where most rug pulls happen.
  {
    const d = ageDays(input.oldestPoolCreatedAt, now);
    checks.push({
      id: "age",
      title: "Has been trading for a while",
      value: d == null ? "n/a" : d < 1 ? `${Math.max(1, Math.round(d * 24))} hours` : `${Math.round(d)} days`,
      // A major token's top pools can be new even though the token is years old, so pool age says nothing there.
      status: input.isStablecoinOrMajor ? "ok" : d == null ? "unknown" : d < 3 ? "bad" : d < 14 ? "warn" : "ok",
      explain:
        input.isStablecoinOrMajor
          ? "A major, widely listed token. Its pools may be new, but the token itself is established."
          : d == null
          ? "We could not tell when trading started."
          : d < 3
            ? "This token started trading only a few days ago. Most scams and crashes happen in the first days."
            : d < 14
              ? "This token is less than two weeks old. New tokens are very risky."
              : "This token has been trading for a while.",
    });
  }

  // 3. Holder concentration. For long-established, deeply liquid tokens big holders are usually
  // treasuries, vesting contracts and exchanges, so we soften the penalty.
  {
    const p = input.top10HolderPct;
    checks.push({
      id: "holders",
      title: "Not owned by a few wallets",
      value: p == null ? "n/a" : `Top 10 own ${p.toFixed(1)}%`,
      status: input.isStablecoinOrMajor
        ? p == null ? "unknown" : p > 70 ? "warn" : "ok"
        : p == null ? "unknown" : p > 50 ? (established ? "warn" : "bad") : p > 30 ? "warn" : "ok",
      explain:
        p == null
          ? "Holder data is not available for this token yet."
          : input.isStablecoinOrMajor && p > 70
            ? "Ten wallets hold most of the supply. For a major token these are usually exchanges, bridges or the issuer, but it still means a few parties control most of it."
          : p > 50 && !input.isStablecoinOrMajor
            ? established
              ? "Ten wallets own more than half of all tokens. For an older token these are often the team treasury, locked vesting or exchanges, but a big sale would still hurt the price."
              : "Ten wallets own more than half of all tokens. If they sell, the price can collapse."
            : p > 30 && !input.isStablecoinOrMajor
              ? "A small group of wallets owns a big share. Watch out for large sell-offs."
              : "Ownership is reasonably spread out." +
                (input.isStablecoinOrMajor && p > 30 ? " (Large holders here are usually exchanges or the issuer.)" : ""),
    });
  }

  // 4. Mint authority: someone can print more tokens.
  {
    const y = isYes(input.mintAuthority);
    checks.push({
      id: "mint",
      title: "No one can print more tokens",
      value: y == null ? "n/a" : y ? "Enabled" : "Disabled",
      weight: input.isStablecoinOrMajor ? 0.5 : 1,
      status: y == null ? "unknown" : y ? (trusted ? "warn" : "bad") : "ok",
      explain:
        y == null
          ? "We could not check whether new tokens can be created."
          : y
            ? trusted
              ? "The issuer can create new tokens. That's normal for stablecoins, staked or bridged tokens, but it means you trust the issuer."
              : "The creator can still print unlimited new tokens, which would make yours worth less."
            : "The supply is fixed. Nobody can print more.",
    });
  }

  // 5. Freeze authority: someone can freeze your tokens so you cannot sell.
  {
    const y = isYes(input.freezeAuthority);
    checks.push({
      id: "freeze",
      title: "No one can freeze your tokens",
      value: y == null ? "n/a" : y ? "Enabled" : "Disabled",
      weight: input.isStablecoinOrMajor ? 0.5 : 1,
      status: y == null ? "unknown" : y ? (trusted ? "warn" : "bad") : "ok",
      explain:
        y == null
          ? "We could not check whether tokens can be frozen."
          : y
            ? trusted
              ? "The issuer can freeze wallets (common for regulated stablecoins and some bridged tokens)."
              : "The creator can freeze your tokens so you can never sell them. This is a classic scam setup."
            : "Nobody can freeze the tokens in your wallet.",
    });
  }

  // 6. Honeypot: you can buy but cannot sell.
  {
    const h = input.isHoneypot;
    checks.push({
      id: "honeypot",
      title: "You can sell after you buy",
      value: h === true ? "Honeypot" : h === false ? "Not a honeypot" : "Unknown",
      status: h === true ? "bad" : h === false ? "ok" : "unknown",
      explain:
        h === true
          ? "This looks like a honeypot: people can buy but not sell. Do not buy."
          : h === false
            ? "No signs that selling is blocked."
            : "There is no honeypot data for this token.",
    });
  }

  // 7. Developer holdings.
  {
    const p = input.developerHoldingPct;
    checks.push({
      id: "dev",
      title: "Creator doesn't hold too much",
      value: p == null ? "n/a" : `${p.toFixed(1)}%`,
      status: p == null ? "unknown" : p > 20 ? "bad" : p > 10 ? "warn" : "ok",
      explain:
        p == null
          ? "We could not see how much the creator holds."
          : p > 20
            ? "The creator's wallet holds a large share and could dump it at any time."
            : p > 10
              ? "The creator still holds a noticeable share."
              : "The creator holds only a small share.",
    });
  }

  // 8. Volatility in the last 24h.
  {
    const c = input.priceChange24hPct;
    const a = c == null ? null : Math.abs(c);
    checks.push({
      id: "volatility",
      title: "Price is not swinging wildly",
      value: c == null ? "n/a" : `${c > 0 ? "+" : ""}${c.toFixed(1)}% in 24h`,
      status: a == null ? "unknown" : a > 60 ? "bad" : a > 25 ? "warn" : "ok",
      explain:
        a == null
          ? "No recent price change data."
          : a > 60
            ? "The price moved more than 60% in a day. You could lose a lot very quickly."
            : a > 25
              ? "The price moved a lot today. Expect big swings."
              : "The price has been fairly stable today.",
    });
  }

  // 9. Trading activity.
  {
    const v = input.volume24hUsd;
    checks.push({
      id: "activity",
      title: "People are actually trading it",
      value: v == null ? "n/a" : `${usd(v)} in 24h`,
      status: v == null ? "unknown" : v < 1_000 ? "bad" : v < 25_000 ? "warn" : "ok",
      explain:
        v == null
          ? "No trading volume data."
          : v < 1_000
            ? "Almost nobody traded this token today. It may be hard to sell."
            : v < 25_000
              ? "Trading is thin. Selling a large amount could be slow or costly."
              : "There is active trading, so it should be easy to buy and sell.",
    });
  }

  // 10. Launchpad / bonding curve not graduated.
  if (input.launchpadCompleted === false) {
    checks.push({
      id: "launchpad",
      title: "Finished its launch phase",
      value: "Still on launchpad",
      status: "bad",
      explain:
        "This token is still on a launchpad bonding curve. These are the riskiest tokens on Solana and most go to zero.",
    });
  }

  // 11. GeckoTerminal trust score, as a supporting signal.
  if (input.gtScore != null) {
    const s = input.gtScore;
    checks.push({
      id: "gtscore",
      title: "GeckoTerminal trust score",
      value: `${s.toFixed(0)}/100`,
      status: s < 30 ? "bad" : s < 55 ? "warn" : "ok",
      explain:
        s < 30
          ? "CoinGecko's GeckoTerminal score for this token is very low."
          : s < 55
            ? "CoinGecko's GeckoTerminal score is middling."
            : "CoinGecko's GeckoTerminal score is good.",
    });
  }

  if (input.skipChecks?.length) {
    const skip = new Set(input.skipChecks);
    for (let i = checks.length - 1; i >= 0; i--) if (skip.has(checks[i].id)) checks.splice(i, 1);
  }
  for (const c of checks) if (c.status === "warn" || c.status === "bad") c.issue = ISSUE[c.id];

  let score = 100;
  for (const c of checks) score -= PENALTY[c.status] * (c.weight ?? 1);
  score = Math.max(0, Math.min(100, Math.round(score)));

  const bads = checks.filter((c) => c.status === "bad").length;
  const hardStop = checks.some((c) => (c.id === "honeypot" || c.id === "freeze") && c.status === "bad");
  let verdict: Verdict = hardStop || bads >= 2 || score < 45 ? "high-risk" : bads === 1 || score < 75 ? "be-careful" : "looks-ok";

  // If none of the scam checks could run, we can't say the token "passes our basic checks".
  const core = checks.filter((c) => c.id === "mint" || c.id === "freeze" || c.id === "honeypot");
  const unverified = !input.isStablecoinOrMajor && core.length > 0 && core.every((c) => c.status === "unknown");
  if (unverified && verdict === "looks-ok") verdict = "be-careful";

  return { score, verdict, checks, unverified };
}

export function verdictHeadline(v: Verdict, symbol: string, unverified = false): string {
  if (unverified && v !== "high-risk")
    return `We could not verify ${symbol}'s key safety facts (mint, freeze and honeypot data are missing). Treat it as risky and keep any buy small.`;
  switch (v) {
    case "looks-ok":
      return `${symbol} passes our basic checks. Nothing is ever risk-free, so only buy what you can afford to lose.`;
    case "be-careful":
      return `${symbol} has some warning signs. If you buy, keep it small.`;
    case "high-risk":
      return `${symbol} looks dangerous. We recommend you do not buy it.`;
  }
}

/** Pools younger than this are "brand-new" and get a launch score next to the safety score. */
export const LAUNCH_MAX_AGE_HOURS = 72;
/** Beat the Bot: on brand-new tokens the bot says "survive" only at or above this launch score. */
export const LAUNCH_SURVIVE_MIN = 60;

export type LaunchInput = Pick<
  ScoreInput,
  "liquidityUsd" | "volume24hUsd" | "priceChange24hPct" | "top10HolderPct" | "holderCount" | "mintAuthority"
  | "freezeAuthority" | "isHoneypot" | "developerHoldingPct" | "gtScore" | "launchpadCompleted"
>;

/** Unknown data earns nothing, so a launch can never rank above a known weak one just because data is missing. */
const lerp = (v: number | null, lo: number, hi: number, pts: number) =>
  v == null || !Number.isFinite(v) ? 0 : Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * pts;
const logLerp = (v: number | null, lo: number, hi: number, pts: number) =>
  v == null || !(v > 0) ? 0 : lerp(Math.log10(v), Math.log10(lo), Math.log10(hi), pts);

/**
 * Launch score (0-100): how a brand-new token's launch looks *compared with other brand-new tokens*. The safety score
 * marks almost every token under 3 days old as high risk (rightly), so it can't tell launches apart; this one leaves
 * age out and weighs what differs between launches: issuer powers, holder spread, creator share, whether it left the
 * launchpad, real liquidity, buyers and trading. It is not a safety rating, and it is graded in public like the score.
 */
export function launchScore(i: LaunchInput): number {
  if (i.isHoneypot === true) return 0;
  const mint = isYes(i.mintAuthority), freeze = isYes(i.freezeAuthority);
  let pts =
    (mint === false ? 12 : 0) +
    (freeze === false ? 12 : 0) +
    lerp(i.top10HolderPct == null ? null : 80 - i.top10HolderPct, 0, 60, 20) + // top 10 own 80% -> 0, 20% -> 20
    lerp(i.developerHoldingPct == null ? null : 20 - i.developerHoldingPct, 0, 18, 10) + // creator 20% -> 0, 2% -> 10
    // No launchpad details = a direct DEX launch; completed = it left the bonding curve. Unknown (null) earns nothing.
    (i.launchpadCompleted === undefined || i.launchpadCompleted === true ? 8 : 0) +
    logLerp(i.liquidityUsd, 5_000, 250_000, 14) +
    logLerp(i.holderCount, 50, 5_000, 12) +
    logLerp(i.volume24hUsd, 1_000, 500_000, 12);
  const swing = i.priceChange24hPct == null ? 0 : Math.abs(i.priceChange24hPct);
  if (swing > 300) pts -= 10;
  if (i.gtScore != null && Number.isFinite(i.gtScore)) pts = 0.8 * pts + 0.2 * i.gtScore;
  // A creator who can freeze your tokens is the classic scam setup: never a good launch.
  if (freeze === true) pts = Math.min(pts, 15);
  return Math.max(0, Math.min(100, Math.round(pts)));
}
