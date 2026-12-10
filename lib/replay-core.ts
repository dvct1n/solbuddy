// Pure replay logic: re-run the safety rules hour by hour on historical candles.
import { scoreToken, type ScoreInput, type Verdict } from "./scoring.ts";

export type Candle = [number, number, number, number, number, number]; // ts, o, h, l, c, volumeUsd

export type ReplayPoint = { t: number; price: number; score: number; verdict: Verdict };

export type RedFlag = { t: number; score: number; reasons: string[] };

export type ReplayResult = {
  points: ReplayPoint[];
  peak: { t: number; price: number } | null;
  crash: { t: number; price: number; dropPct: number } | null;
  /** The first hour the check was ever red. */
  firstRed: RedFlag | null;
  /** Start of the unbroken high-risk stretch that ran right up to the crash. Null if the check was not red going in. */
  redBeforeCrash: RedFlag | null;
  /** Hours between redBeforeCrash and the crash: the warning a user would really have had. */
  leadHours: number | null;
};

export type ReplayFacts = Pick<ScoreInput, "mintAuthority" | "freezeAuthority" | "isHoneypot" | "developerHoldingPct" | "isStablecoinOrMajor">;

const HOUR = 3600;
const DAY = 24 * HOUR;

/**
 * Static facts (mint/freeze authority, honeypot, dev share) are today's values: CoinGecko has no history for them.
 * Solana mint/freeze authorities can be revoked but never re-added, so "enabled today" means enabled all along.
 * Liquidity and holders have no hourly history, so those checks are left out of the score entirely.
 * Replayed per hour: pool age, 24h price change, 24h volume.
 *
 * Candles only exist for hours with trades, so every 24h window is selected by timestamp, never by counting candles.
 */
export function replay(candles: Candle[], poolCreatedAt: string | null, facts: ReplayFacts, crashThreshold = 0.7): ReplayResult {
  const points: ReplayPoint[] = [];
  const flags: (RedFlag | null)[] = [];
  let peak: ReplayResult["peak"] = null;
  let crash: ReplayResult["crash"] = null;
  let crashIdx = -1;
  let firstRed: RedFlag | null = null;
  const created = poolCreatedAt ?? (candles[0] ? new Date(candles[0][0] * 1000).toISOString() : null);

  let refIdx = -1; // last candle that had closed at or before (t - 24h)
  let volStart = 0; // first candle inside (t - 24h, t]
  let vol24 = 0;

  for (let i = 0; i < candles.length; i++) {
    const [t, , , , close, volume] = candles[i];
    // A candle at ts covers [ts, ts + 1h). "Now" in this replay is the end of candle i.
    const now = t + HOUR;
    while (refIdx + 1 < i && candles[refIdx + 1][0] + HOUR <= now - DAY) refIdx++;
    vol24 += volume || 0;
    while (volStart < i && candles[volStart][0] + HOUR <= now - DAY) vol24 -= candles[volStart++][5] || 0;
    // Price 24h ago = last close before then (no trades means the price stayed there). Before the first day, use the launch price.
    const ref = refIdx >= 0 ? candles[refIdx][4] : candles[0][1];
    const change = ref > 0 ? ((close - ref) / ref) * 100 : null;

    const r = scoreToken({
      liquidityUsd: null,
      volume24hUsd: Math.max(0, vol24),
      oldestPoolCreatedAt: created,
      priceChange24hPct: change,
      top10HolderPct: null,
      holderCount: null,
      gtScore: null,
      launchpadCompleted: undefined,
      ...facts,
      skipChecks: ["liquidity", "holders"],
      now: new Date(now * 1000),
    });
    points.push({ t, price: close, score: r.score, verdict: r.verdict });
    const flag =
      r.verdict === "high-risk"
        ? { t, score: r.score, reasons: r.checks.filter((c) => c.status === "bad").map((c) => `${c.issue} (${c.value})`) }
        : null;
    flags.push(flag);
    if (!firstRed && flag) firstRed = flag;

    // Peaks use closes: the first candles of a new pool often have absurd wicks from the initial liquidity.
    if (!crash) {
      if (!peak || close > peak.price) peak = { t, price: close };
      if (close <= peak.price * (1 - crashThreshold)) {
        crash = { t, price: close, dropPct: ((peak.price - close) / peak.price) * 100 };
        crashIdx = i;
      }
    }
  }

  // Honest lead time: only the red stretch that was still red going into the crash counts.
  let redBeforeCrash: RedFlag | null = null;
  if (crash && crashIdx > 0 && flags[crashIdx - 1]) {
    let j = crashIdx - 1;
    while (j > 0 && flags[j - 1]) j--;
    redBeforeCrash = flags[j];
  }
  const leadHours = crash && redBeforeCrash ? Math.round((crash.t - redBeforeCrash.t) / HOUR) : null;
  return { points, peak, crash, firstRed, redBeforeCrash, leadHours };
}
