import "server-only";
import { createHash } from "node:crypto";
import { getNewSolanaPools, getPoolOhlcv, getTokenInfo, getEstablishedSolanaPools, getTopSolanaPools, getTrendingSolanaPools, tokenIdToAddress } from "./coingecko";
import { MAJORS } from "./constants";
import { hget, hgetall, hset, hsetnx, tryLock } from "./store";
import { receiptAddress, receiptCluster, writeMemo } from "./receipt";
import {
  CANONICAL_VERSION, OUTCOME_HOURS, dailyReport, type DailyReport, batchId, bucketOf, buildCall, calibrate, canonicalBatch, canonicalModel, crashProbability,
  dueForGrading, gradeCall, isCommitted, memoText, needsReceipt, samplesFrom, scoreboard, type Calibration,
  type Batch, type Call, type Outcome, type Scoreboard,
} from "./calls-core";

const BATCHES = "solbuddy:calls:batches";
const OUTCOMES = "solbuddy:calls:outcomes";
const SEEN = "solbuddy:calls:seen"; // mint -> call history (see Seen in makeCalls)
const SKIP = "solbuddy:calls:skip"; // mint -> reason: tokens never to call (stablecoins, wrapped, liquid staking)
const EXCLUDED_CATEGORIES = /stablecoin|liquid staking|bridged|wrapped|tokeni[sz]ed|xstock|real world asset|\brwa\b/;
/** Tokenized stocks (xStocks, Ondo...) keep mint/freeze authority by design and don't rug: not what the record measures. */
const TOKENIZED_NAME = /xstock|tokeni[sz]ed/i;
const STABLE_NAME = /usd|dollar|eur|stable/i;
const ATTEMPTS = "solbuddy:calls:attempts"; // "batch:mint" -> failed grading attempts
/** After this many failed candle fetches a call is recorded as "no-data" and left out of every rate. */
const MAX_GRADE_ATTEMPTS = 6;
/** Per hourly run: the newest pools, up to this many new tokens. Keeps API use small and the run fast. */
const MAX_CALLS_PER_RUN = 40;
const MAX_GRADES_PER_RUN = 120;
const LAUNCHPAD_SAMPLE = 10;
/** Established tokens from CoinGecko's trending pools, so the record has calls across the whole score range. */
const TRENDING_SAMPLE = 15;
const TRENDING_MIN_LIQUIDITY = 50_000;
/**
 * Established tokens may be called again once their last call is this old (graded and done). New tokens are called
 * only once. Without this the trending list runs dry within a few hours and every call is a brand-new token.
 */
const ESTABLISHED_RECALL_HOURS = 24;
const ESTABLISHED_MIN_AGE_HOURS = 72;
const poolAgeHours = (pool: any) => {
  const t = Date.parse(pool.pool_created_at ?? "");
  return Number.isFinite(t) ? (Date.now() - t) / 3_600_000 : 0;
};
/** At most this many trending tokens are looked up per run to fill the trending slots. */
const TRENDING_LOOKUPS = 32;
const LAUNCHPAD_DEXES = new Set(["pump-fun", "raydium-launchlab", "meteora-dbc", "moonshot", "boop-fun", "believe", "bonk-fun", "letsbonk-fun"]);

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

export async function loadBatches(): Promise<Batch[]> {
  const all = await hgetall(BATCHES);
  return Object.values(all).map((v) => JSON.parse(v) as Batch).sort((a, b) => a.at - b.at);
}

export async function loadOutcomes(): Promise<Map<string, Outcome>> {
  const all = await hgetall(OUTCOMES);
  return new Map(Object.entries(all).map(([k, v]) => [k, JSON.parse(v) as Outcome]));
}

/** Score the newest Solana tokens on CoinGecko and commit the batch hash on Solana. */
export async function makeCalls(now = Math.floor(Date.now() / 1000)): Promise<Batch | null> {
  const id = batchId(now);
  if (await hget(BATCHES, id)) return null; // one batch per hour
  // Overlapping runs (scheduled + manual) must not both build and commit a batch for the same hour.
  if (!(await tryLock(`solbuddy:calls:lock:${id}`, 3600))) return null;

  const [pages, trendingPages, topPages, megaPages] = await Promise.all([
    Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => getNewSolanaPools(p).catch(() => null))),
    Promise.all([1, 2, 3].map((p) => getTrendingSolanaPools(p).catch(() => null))),
    Promise.all([1, 2, 3, 4, 5].map((p) => getTopSolanaPools(p).catch(() => null))),
    // Megafilter needs a paid CoinGecko plan; on other plans these come back null and the two lists above still work.
    Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map((p) =>
      getEstablishedSolanaPools(p, ESTABLISHED_MIN_AGE_HOURS, TRENDING_MIN_LIQUIDITY).catch(() => null))),
  ]);
  type Candidate = { pool: any; token: any; mint: string; source: "new" | "trending" };
  // A mint is only claimed by a list once it passes that list's filter, so a trending token that is too small to count
  // as established can still be called as a new token.
  const claimed = new Set<string>();
  const collect = (list: typeof pages, source: Candidate["source"], keep: (pool: any) => boolean) => {
    const out: Candidate[] = [];
    for (const page of list) {
      if (!page) continue;
      for (const pool of page.pools) {
        const mint = tokenIdToAddress(pool.base_token_id);
        if (!mint || claimed.has(mint) || MAJORS.has(mint) || !keep(pool)) continue;
        claimed.add(mint);
        out.push({ pool, token: page.tokens.get(pool.base_token_id) ?? null, mint, source });
      }
    }
    return out;
  };
  // Trending first so a token that is both new and trending counts once, as trending.
  // "trending" = established tokens: CoinGecko trending pools first, then the top pools by 24h volume, then the most-traded
  // pools at least 3 days old from the Megafilter.
  const trending = collect([...trendingPages, ...topPages, ...megaPages], "trending", (pool) =>
    (num(pool.reserve_in_usd) ?? 0) >= TRENDING_MIN_LIQUIDITY && !LAUNCHPAD_DEXES.has(pool.dex)
      && poolAgeHours(pool) >= ESTABLISHED_MIN_AGE_HOURS // a few hours old is a new token, whatever list it is on
      && (num(pool.fdv_usd) ?? 0) < 2_000_000_000, // large caps are not what a newcomer needs checked
  );
  const candidates = collect(pages, "new", () => true);
  // Most brand-new pools are launchpad bonding curves that all score ~0. To learn something, each run takes mostly
  // tradable pools (a real DEX pool with at least $5K liquidity), plus a smaller sample of launchpad tokens.
  const isLaunchpad = (dex: string) => LAUNCHPAD_DEXES.has(dex);
  const tradable = candidates.filter((c) => !isLaunchpad(c.pool.dex) && (num(c.pool.reserve_in_usd) ?? 0) >= 5_000);
  const launchpad = candidates.filter((c) => isLaunchpad(c.pool.dex));
  const skipped = await hgetall(SKIP).catch(() => ({} as Record<string, string>));
  // Call history per mint. New format: {"b": batch id, "at": call time, "n": ever called as a new token}. Older
  // entries hold only the batch id; their details come from that batch (before f542f4b each mint was called once).
  type Seen = { b: string; at: number; n: boolean };
  const batchCache = new Map<string, Promise<Batch | null>>();
  const seenOf = async (mint: string): Promise<Seen | null> => {
    const raw = await hget(SEEN, mint);
    if (!raw) return null;
    if (raw.startsWith("{")) return JSON.parse(raw) as Seen;
    if (!batchCache.has(raw)) batchCache.set(raw, getBatch(raw));
    const call = (await batchCache.get(raw))?.calls.find((x) => x.mint === mint);
    // Unknown history counts as a new-token call: never called twice is the safe side.
    return { b: raw, at: call?.at ?? Date.parse(`${raw}:00:00Z`) / 1000, n: !call || call.source !== "trending" };
  };
  const seen = new Map<string, Seen | null>();
  const history = async (mint: string) => {
    if (!seen.has(mint)) seen.set(mint, await seenOf(mint));
    return seen.get(mint)!;
  };
  const notYet = async (c: Candidate) => {
    if (skipped[c.mint]) return false;
    const h = await history(c.mint);
    if (!h) return true;
    // A token called as brand-new is never called again. Established tokens come back once their last call is a full
    // 24 hours old (exact call time, not the batch hour).
    return c.source === "trending" && !h.n && h.at <= now - ESTABLISHED_RECALL_HOURS * 3600;
  };

  const toCall = async ({ pool, token, mint, source }: Candidate): Promise<Call | null> => {
    if (TOKENIZED_NAME.test(`${token?.name ?? ""} ${pool?.name ?? ""}`)) {
      await hset(SKIP, mint, "tokenized");
      return null;
    }
    // Stablecoins whose CoinGecko categories are empty (seen: USDG, USD1): a dollar-named token trading at ~$1.
    const price = num(pool.base_token_price_usd);
    if (price != null && price > 0.97 && price < 1.03 && STABLE_NAME.test(`${token?.symbol ?? ""} ${token?.name ?? ""}`)) {
      await hset(SKIP, mint, "stable");
      return null;
    }
    // The score needs the security data (authorities, honeypot, holders). If CoinGecko can't give it, try once
    // more, then skip the token rather than commit a score SolBuddy would never show.
    const info = await getTokenInfo(mint)
      .catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => getTokenInfo(mint)))
      .catch(() => null);
    if (!info) return null;
    // Stablecoins, wrapped and liquid-staking tokens are not rug candidates; leave them out for good, so they don't
    // take a slot again every hour.
    if (EXCLUDED_CATEGORIES.test(((info as any).categories ?? []).join(" ").toLowerCase())) {
      await hset(SKIP, mint, "category");
      return null;
    }
    const call = buildCall(
      {
        mint,
        symbol: token?.symbol ?? info?.symbol ?? "?",
        name: token?.name ?? info?.name ?? "",
        pool: pool.address,
        dex: pool.dex,
        poolCreatedAt: pool.pool_created_at,
        priceUsd: num(pool.base_token_price_usd),
        liquidityUsd: num(pool.reserve_in_usd),
        volume24hUsd: num(pool.volume_usd?.h24),
        priceChange24hPct: num(pool.price_change_percentage?.h24),
        top10HolderPct: num(info?.holders?.distribution_percentage?.top_10),
        holderCount: info?.holders?.count ?? null,
        mintAuthority: info?.mint_authority,
        freezeAuthority: info?.freeze_authority,
        isHoneypot: info?.is_honeypot,
        developerHoldingPct: num(info?.developer_holding_percentage),
        gtScore: num(info?.gt_score),
        launchpadCompleted: info?.launchpad_details ? info.launchpad_details.completed : undefined,
      },
      now,
    );
    return call ? { ...call, source } : null;
  };

  // Established: spread the list over the day. With E eligible established tokens and a 24h recall, ceil(E/24) a run
  // keeps every batch mixed instead of using the whole list up in a few hours. Never-called first, then the oldest.
  const eligible = trending.filter((c) => !skipped[c.mint]);
  const quota = Math.min(TRENDING_SAMPLE, Math.max(1, Math.ceil(eligible.length / ESTABLISHED_RECALL_HOURS)));
  const queue: { c: Candidate; at: number }[] = [];
  for (const c of eligible) if (await notYet(c)) queue.push({ c, at: (await history(c.mint))?.at ?? 0 });
  queue.sort((a, b) => a.at - b.at);
  const trendingCalls: Call[] = [];
  for (let i = 0; i < queue.length && i < TRENDING_LOOKUPS && trendingCalls.length < quota; i += 8) {
    const got = await mapLimit(queue.slice(i, Math.min(i + 8, TRENDING_LOOKUPS)).map((q) => q.c), 8, toCall);
    for (const c of got) if (c && trendingCalls.length < quota) trendingCalls.push(c);
  }

  const fresh: Candidate[] = [];
  const take = async (list: Candidate[], max: number) => {
    for (const c of list) {
      if (trendingCalls.length + fresh.length >= MAX_CALLS_PER_RUN || max <= 0) break;
      if (fresh.includes(c) || !(await notYet(c))) continue;
      fresh.push(c);
      max--;
    }
  };
  await take(tradable, MAX_CALLS_PER_RUN - LAUNCHPAD_SAMPLE - trendingCalls.length);
  await take(launchpad, MAX_CALLS_PER_RUN - trendingCalls.length - fresh.length);

  const calls = [...trendingCalls, ...(await mapLimit(fresh, 8, toCall)).filter((c): c is Call => c != null)];
  if (!calls.length) return null;

  const hash = createHash("sha256").update(canonicalBatch(id, calls, CANONICAL_VERSION)).digest("hex");
  const batch: Batch = { id, v: CANONICAL_VERSION, at: now, calls, hash, receipt: null };
  // Store first (only if no batch exists for this hour), then commit on-chain; the memo is the public proof.
  if (!(await hsetnx(BATCHES, id, JSON.stringify(batch)))) return null;
  for (const c of calls) {
    const prev = await history(c.mint);
    await hset(SEEN, c.mint, JSON.stringify({ b: id, at: c.at, n: Boolean(prev?.n) || c.source !== "trending" } satisfies Seen));
  }
  await commit(batch);
  return batch;
}

async function commit(batch: Batch): Promise<boolean> {
  try {
    batch.receipt = await writeMemo(memoText(batch));
    if (batch.receipt) await hset(BATCHES, batch.id, JSON.stringify(batch));
    return Boolean(batch.receipt);
  } catch (e) {
    console.error("receipt failed", batch.id, e instanceof Error ? e.message : e);
    return false;
  }
}

/**
 * Retry the memo for recent batches whose receipt did not land (RPC down, wallet empty). Only within a short
 * window after the call; after that the batch stays uncommitted and is left out of the record for good.
 */
export async function retryReceipts(now = Math.floor(Date.now() / 1000)): Promise<number> {
  let n = 0;
  for (const b of needsReceipt(await loadBatches(), now)) if (await commit(b)) n++;
  return n;
}

/** Grade every call whose 24 hours are up, from the pool's hourly candles at call time + 24h. */
export async function gradeDue(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const [batches, outcomes, attemptsRaw] = await Promise.all([loadBatches(), loadOutcomes(), hgetall(ATTEMPTS)]);
  const attempts = new Map(Object.entries(attemptsRaw).map(([k, v]) => [k, Number(v) || 0]));
  const due = dueForGrading(batches, outcomes, now, attempts).slice(0, MAX_GRADES_PER_RUN);
  const graded = await mapLimit(due, 8, async ({ batch, call, attempts: tried }) => {
    const key = `${batch}:${call.mint}`;
    try {
      // Candles up to call + 24h (+1h so the closing candle is included), whenever this job runs.
      const end = call.at + OUTCOME_HOURS * 3600 + 3600;
      const candles = await getPoolOhlcv(call.pool, call.mint, "hour", OUTCOME_HOURS + 4, 0, end);
      const o = gradeCall(call, candles, batch, now);
      await hset(OUTCOMES, key, JSON.stringify(o));
      return 1;
    } catch {
      if (tried + 1 >= MAX_GRADE_ATTEMPTS) {
        const o: Outcome = { mint: call.mint, batch, checkedAt: now, priceAfterUsd: null, changePct: null, worstPct: null, result: "no-data" };
        await hset(OUTCOMES, key, JSON.stringify(o));
      } else {
        await hset(ATTEMPTS, key, String(tried + 1));
      }
      return 0; // try again next run
    }
  });
  return graded.reduce<number>((s, x) => s + x, 0);
}

const META = "solbuddy:calls:meta";

export async function getBatch(id: string): Promise<Batch | null> {
  const v = await hget(BATCHES, id);
  return v ? (JSON.parse(v) as Batch) : null;
}

/** One call with its outcome (if graded) and its batch receipt. */
export async function getCall(batch: string, mint: string): Promise<{ call: Call; batch: Batch; outcome: Outcome | null } | null> {
  const b = await getBatch(batch);
  const call = b?.calls.find((c) => c.mint === mint);
  if (!b || !call) return null;
  const o = await hget(OUTCOMES, `${batch}:${mint}`);
  return { call, batch: b, outcome: o ? (JSON.parse(o) as Outcome) : null };
}

export type GradedCall = Call & { batch: string; outcome: Outcome };

export type PublicRecord = {
  board: Scoreboard;
  batches: { id: string; at: number; calls: number; hash: string; receipt: Batch["receipt"] }[];
  /** Latest graded calls, newest first. */
  recent: GradedCall[];
  /** Calls from the newest batch, still waiting for their 24 hours. */
  latestBatch: (Call & { batch: string })[];
  /** Red calls that crashed: the "called it" list. */
  calledIt: GradedCall[];
  /** The wallet that signs every receipt memo, so anyone can list its transactions. */
  receiptWallet: { address: string; cluster: "mainnet" | "devnet" } | null;
  /** Score -> crash probability, learned from the graded calls above. Null until there are enough of them. */
  calibration?: Calibration | null;
  /** The latest model version committed on Solana. */
  model?: ModelVersion | null;
  updatedAt: number;
};

export type ModelVersion = { hash: string; at: number; graded: number; receipt: Batch["receipt"]; bins: Calibration["bins"] };
const MODELS = "solbuddy:calls:models"; // hash -> { text, version }
/** A new model version is committed at most this often (it changes a little with every graded hour). */
const MODEL_EVERY_HOURS = 6;

/** Commit the current calibration on Solana when it changed and the last version is old enough. */
export async function commitModel(rec: PublicRecord, now = Math.floor(Date.now() / 1000)): Promise<ModelVersion | null> {
  if (!rec.calibration) return null;
  const text = canonicalModel(rec.calibration);
  const hash = createHash("sha256").update(text).digest("hex");
  const lastRaw = await hget(META, "model");
  const last = lastRaw ? (JSON.parse(lastRaw) as ModelVersion) : null;
  if (last && (last.hash === hash || now - last.at < MODEL_EVERY_HOURS * 3600)) return null;
  let receipt: Batch["receipt"] = null;
  try {
    receipt = await writeMemo(`SolBuddy model ${new Date(now * 1000).toISOString().slice(0, 13)}Z graded=${rec.calibration.graded} sha256=${hash}`);
  } catch (e) {
    console.error("model receipt failed", e instanceof Error ? e.message : e);
    return null; // try again next run; an uncommitted model is never shown as current
  }
  const v: ModelVersion = { hash, at: now, graded: rec.calibration.graded, receipt, bins: rec.calibration.bins };
  await hset(MODELS, hash, JSON.stringify({ text, version: v }));
  await hset(META, "model", JSON.stringify(v));
  rec.model = v;
  await hset(META, "record", JSON.stringify(rec));
  return v;
}

export async function getModelText(hash: string): Promise<string | null> {
  const v = await hget(MODELS, hash);
  return v ? (JSON.parse(v).text as string) : null;
}

/** Recompute the scoreboard after a run and cache it, so token checks can show rug odds with one read. */
export async function refreshBoard(): Promise<PublicRecord> {
  const [batches, outcomes] = await Promise.all([loadBatches(), loadOutcomes()]);
  const graded: GradedCall[] = [];
  for (const b of batches.filter(isCommitted)) for (const c of b.calls) {
    const o = outcomes.get(`${b.id}:${c.mint}`);
    if (o && o.result !== "no-data") graded.push({ ...c, batch: b.id, outcome: o });
  }
  graded.sort((a, b) => b.at - a.at);
  const rec: PublicRecord = {
    board: scoreboard(batches, outcomes),
    batches: batches.map((b) => ({ id: b.id, at: b.at, calls: b.calls.length, hash: b.hash, receipt: b.receipt })).reverse(),
    recent: graded.slice(0, 30),
    latestBatch: (batches[batches.length - 1]?.calls ?? [])
      .map((c) => ({ ...c, batch: batches[batches.length - 1].id }))
      .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))
      .slice(0, 12),
    calledIt: graded.filter((g) => g.verdict === "high-risk" && g.outcome.result === "crashed").slice(0, 12),
    receiptWallet: await receiptAddress().then((a) => (a ? { address: a, cluster: receiptCluster() } : null)),
    calibration: calibrate(samplesFrom(batches, outcomes)),
    model: await hget(META, "model").then((v) => (v ? (JSON.parse(v) as ModelVersion) : null)),
    updatedAt: Math.floor(Date.now() / 1000),
  };
  await hset(META, "record", JSON.stringify(rec));
  return rec;
}

export async function getPublicRecord(): Promise<PublicRecord | null> {
  const v = await hget(META, "record").catch(() => null);
  return v ? (JSON.parse(v) as PublicRecord) : null;
}

export type RugOdds = {
  bucket: string;
  crashed: number;
  graded: number;
  crashRate: number;
  /** Crash probability from the self-calibrating model (committed on Solana), when there is one. */
  model?: { p: number; graded: number; hash: string; receipt: Batch["receipt"] } | null;
};

/** How often new tokens with this score crashed within 24h. Null until there is enough graded data. */
export async function rugOdds(score: number): Promise<RugOdds | null> {
  const rec = await getPublicRecord();
  if (!rec) return null;
  // Prefer the calibrated model, and only the version that is committed on Solana.
  if (rec.model?.receipt && rec.model.bins?.length) {
    const { p, bin } = crashProbability({ bins: rec.model.bins } as Calibration, score);
    return {
      bucket: `${bin.min}-${bin.max}`, crashed: bin.crashed, graded: bin.n, crashRate: p,
      model: { p, graded: rec.model.graded, hash: rec.model.hash, receipt: rec.model.receipt },
    };
  }
  const bucket = bucketOf(score);
  const t = rec.board.byBucket[bucket];
  if (!t || t.graded < 20 || t.crashRate == null) return null;
  return { bucket, crashed: t.crashed, graded: t.graded, crashRate: t.crashRate };
}

/** The daily report for one UTC day ("YYYY-MM-DD"). */
export async function getDailyReport(day: string): Promise<DailyReport> {
  const [batches, outcomes] = await Promise.all([loadBatches(), loadOutcomes()]);
  return dailyReport(batches, outcomes, day);
}

/** The newest UTC day that has at least one graded call, or null before the first grades. */
export async function latestReportDay(): Promise<string | null> {
  const rec = await getPublicRecord();
  const g = rec?.recent?.[0];
  return g ? g.batch.slice(0, 10) : null;
}
