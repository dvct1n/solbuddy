import "server-only";
import { createHash } from "node:crypto";
import { getNewSolanaPools, getPoolOhlcv, getTokenInfo, tokenIdToAddress } from "./coingecko";
import { hget, hgetall, hset } from "./store";
import { receiptAddress, receiptCluster, writeMemo } from "./receipt";
import {
  batchId, bucketOf, buildCall, canonicalBatch, dueForGrading, gradeCall, memoText, scoreboard,
  type Batch, type Call, type Outcome, type Scoreboard,
} from "./calls-core";

const BATCHES = "solbuddy:calls:batches";
const OUTCOMES = "solbuddy:calls:outcomes";
const SEEN = "solbuddy:calls:seen"; // mint -> batch id, so a token is only called once
/** Per hourly run: the newest pools, up to this many new tokens. Keeps API use small and the run fast. */
const MAX_CALLS_PER_RUN = 40;
const MAX_GRADES_PER_RUN = 120;
const LAUNCHPAD_SAMPLE = 10;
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

  const pages = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((p) => getNewSolanaPools(p).catch(() => null)));
  const seenNow = new Set<string>();
  const candidates: { pool: any; token: any; mint: string }[] = [];
  for (const page of pages) {
    if (!page) continue;
    for (const pool of page.pools) {
      const mint = tokenIdToAddress(pool.base_token_id);
      if (!mint || seenNow.has(mint)) continue;
      seenNow.add(mint);
      candidates.push({ pool, token: page.tokens.get(pool.base_token_id) ?? null, mint });
    }
  }
  // Most brand-new pools are launchpad bonding curves that all score ~0. To learn something, each run takes mostly
  // tradable pools (a real DEX pool with at least $5K liquidity), plus a smaller sample of launchpad tokens.
  const isLaunchpad = (dex: string) => LAUNCHPAD_DEXES.has(dex);
  const tradable = candidates.filter((c) => !isLaunchpad(c.pool.dex) && (num(c.pool.reserve_in_usd) ?? 0) >= 5_000);
  const launchpad = candidates.filter((c) => isLaunchpad(c.pool.dex));
  const fresh: typeof candidates = [];
  const take = async (list: typeof candidates, max: number) => {
    for (const c of list) {
      if (fresh.length >= MAX_CALLS_PER_RUN || max <= 0) break;
      if (fresh.includes(c) || (await hget(SEEN, c.mint))) continue;
      fresh.push(c);
      max--;
    }
  };
  await take(tradable, MAX_CALLS_PER_RUN - LAUNCHPAD_SAMPLE);
  await take(launchpad, MAX_CALLS_PER_RUN - fresh.length);

  const calls = (
    await mapLimit(fresh, 8, async ({ pool, token, mint }): Promise<Call | null> => {
      const info = await getTokenInfo(mint).catch(() => null);
      return buildCall(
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
    })
  ).filter((c): c is Call => c != null);
  if (!calls.length) return null;

  const hash = createHash("sha256").update(canonicalBatch(id, calls)).digest("hex");
  const batch: Batch = { id, at: now, calls, hash, receipt: null };
  // Store first, then commit on-chain; the memo is the public proof of the stored hash.
  await hset(BATCHES, id, JSON.stringify(batch));
  for (const c of calls) await hset(SEEN, c.mint, id);
  try {
    batch.receipt = await writeMemo(memoText(batch));
    if (batch.receipt) await hset(BATCHES, id, JSON.stringify(batch));
  } catch (e) {
    console.error("receipt failed", e);
  }
  return batch;
}

/** Grade every call whose 24 hours are up, from the pool's hourly candles at call time + 24h. */
export async function gradeDue(now = Math.floor(Date.now() / 1000)): Promise<number> {
  const [batches, outcomes] = await Promise.all([loadBatches(), loadOutcomes()]);
  const due = dueForGrading(batches, outcomes, now).slice(0, MAX_GRADES_PER_RUN);
  const graded = await mapLimit(due, 8, async ({ batch, call }) => {
    try {
      const candles = await getPoolOhlcv(call.pool, call.mint, "hour", 60, 0);
      const o = gradeCall(call, candles, batch, now);
      await hset(OUTCOMES, `${batch}:${call.mint}`, JSON.stringify(o));
      return 1;
    } catch {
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
  updatedAt: number;
};

/** Recompute the scoreboard after a run and cache it, so token checks can show rug odds with one read. */
export async function refreshBoard(): Promise<PublicRecord> {
  const [batches, outcomes] = await Promise.all([loadBatches(), loadOutcomes()]);
  const graded: GradedCall[] = [];
  for (const b of batches) for (const c of b.calls) {
    const o = outcomes.get(`${b.id}:${c.mint}`);
    if (o) graded.push({ ...c, batch: b.id, outcome: o });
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
    updatedAt: Math.floor(Date.now() / 1000),
  };
  await hset(META, "record", JSON.stringify(rec));
  return rec;
}

export async function getPublicRecord(): Promise<PublicRecord | null> {
  const v = await hget(META, "record").catch(() => null);
  return v ? (JSON.parse(v) as PublicRecord) : null;
}

/** How often new tokens with this score crashed within 24h. Null until there is enough graded data. */
export async function rugOdds(score: number): Promise<{ bucket: string; crashed: number; graded: number; crashRate: number } | null> {
  const rec = await getPublicRecord();
  if (!rec) return null;
  const bucket = bucketOf(score);
  const t = rec.board.byBucket[bucket];
  if (!t || t.graded < 20 || t.crashRate == null) return null;
  return { bucket, crashed: t.crashed, graded: t.graded, crashRate: t.crashRate };
}
