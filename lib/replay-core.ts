// Pure replay logic: re-run the safety rules hour by hour on historical candles.
import { scoreToken, type ScoreInput, type Verdict } from "./scoring.ts";

export type Candle = [number, number, number, number, number, number]; // ts, o, h, l, c, volumeUsd

export type ReplayPoint = { t: number; price: number; score: number; verdict: Verdict };

export type ReplayResult = {
  points: ReplayPoint[];
  peak: { t: number; price: number } | null;
  crash: { t: number; price: number; dropPct: number } | null;
  firstRed: { t: number; score: number; reasons: string[] } | null;
  leadHours: number | null;
};

/**
 * Static facts (mint/freeze authority, honeypot, dev share) are today's values: CoinGecko has no history for them.
 * Liquidity and holders have no hourly history either, so they are left out (unknown) to stay honest.
 * Replayed per hour: pool age, 24h price change, 24h volume.
 */
export function replay(
  candles: Candle[],
  poolCreatedAt: string | null,
  staticFacts: Pick<ScoreInput, "mintAuthority" | "freezeAuthority" | "isHoneypot" | "developerHoldingPct">,
  crashThreshold = 0.7,
): ReplayResult {
  const points: ReplayPoint[] = [];
  let peak: ReplayResult["peak"] = null;
  let crash: ReplayResult["crash"] = null;
  let firstRed: ReplayResult["firstRed"] = null;
  const created = poolCreatedAt ?? (candles[0] ? new Date(candles[0][0] * 1000).toISOString() : null);

  for (let i = 0; i < candles.length; i++) {
    // Peaks use closes: the first candles of a new pool often have absurd wicks from the initial liquidity.
    const [t, , , , close] = candles[i];
    const ref = i >= 24 ? candles[i - 24][4] : candles[0][1];
    const vol24 = candles.slice(Math.max(0, i - 23), i + 1).reduce((s, c) => s + (c[5] || 0), 0);
    const change = ref > 0 ? ((close - ref) / ref) * 100 : null;
    const r = scoreToken({
      liquidityUsd: null,
      volume24hUsd: vol24,
      oldestPoolCreatedAt: created,
      priceChange24hPct: change,
      top10HolderPct: null,
      holderCount: null,
      gtScore: null,
      launchpadCompleted: undefined,
      ...staticFacts,
      now: new Date(t * 1000),
    });
    points.push({ t, price: close, score: r.score, verdict: r.verdict });

    if (!peak || close > peak.price) peak = { t, price: close };
    if (!crash && peak && close <= peak.price * (1 - crashThreshold)) {
      crash = { t, price: close, dropPct: ((peak.price - close) / peak.price) * 100 };
    }
    if (!firstRed && r.verdict === "high-risk") {
      firstRed = {
        t,
        score: r.score,
        reasons: r.checks.filter((c) => c.status === "bad").map((c) => `${c.title} (${c.value})`),
      };
    }
  }
  const leadHours = crash && firstRed && firstRed.t <= crash.t ? Math.round((crash.t - firstRed.t) / 3600) : null;
  return { points, peak, crash, firstRed, leadHours };
}
