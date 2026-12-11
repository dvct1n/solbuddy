import "server-only";
// The hourly Proof-of-Call + Beat the Bot run, shared by the authenticated trigger (GitHub Actions) and the public,
// throttled one (/api/calls/kick, pinged by visitors and an external cron), so the record keeps going even when one
// trigger misses.
import { commitModel, gradeDue, loadBatches, makeCalls, refreshBoard, retryReceipts } from "./calls";
import { batchId } from "./calls-core";
import { commitRounds, gradeRounds, refreshGame } from "./game";
import { hget, hset, releaseLock, tryLock } from "./store";
import { hasReceiptSigner } from "./receipt";
import { asBackgroundJob } from "./coingecko";

const META = "solbuddy:tick:meta"; // "last" -> unix seconds the last run started
/** A run takes well under this; overlapping runs skip instead of doing the work twice. */
const RUN_LOCK_SECONDS = 290;

export async function lastRun(): Promise<number> {
  return Number(await hget(META, "last").catch(() => null)) || 0;
}

/**
 * Whether a run is due now: at most one run per clock hour, from 5 minutes past (so CoinGecko's lists have moved and
 * every trigger, kick or GitHub, lands on the same single run). Grading, receipts and rounds ride along with it, so a
 * failing call keeps its one try per hour.
 */
export async function runDue(now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const minute = Math.floor((now % 3600) / 60);
  if (minute < 5) return false;
  const last = await lastRun();
  return Math.floor(last / 3600) < Math.floor(now / 3600);
}

export type TickResult = Record<string, unknown> | null;

/** Run once. Returns null when another run holds the lock. The lock is released when the run ends. */
export async function runTick(): Promise<TickResult> {
  if (!(await tryLock(LOCK, RUN_LOCK_SECONDS))) return null;
  try {
    return await asBackgroundJob(runOnce); // CoinGecko requests made once each, as the run has its own retries
  } finally {
    await releaseLock(LOCK).catch(() => {});
  }
}

const LOCK = "solbuddy:tick:lock";

async function runOnce(): Promise<Record<string, unknown>> {
  // Claim this hour first: if the run fails part-way, it is not retried every few minutes; the next hour picks up
  // whatever is left (every step is idempotent and works on what is due).
  await hset(META, "last", String(Math.floor(Date.now() / 1000)));
  const graded = await gradeDue();
  const recommitted = await retryReceipts();
  const batch = await makeCalls();
  const rec = await refreshBoard();
  const model = await commitModel(rec);
  // Beat the Bot: commit rounds whose pick window closed, grade them, rank players.
  const batches = await loadBatches();
  const roundsCommitted = await commitRounds(batches);
  const roundTokensGraded = await gradeRounds(batches);
  await refreshGame(batches);
  return {
    roundsCommitted,
    roundTokensGraded,
    model: model ? { hash: model.hash, graded: model.graded, receipt: model.receipt } : null,
    graded,
    recommitted,
    batch: batch ? { id: batch.id, calls: batch.calls.length, hash: batch.hash, receipt: batch.receipt } : null,
    receipts: hasReceiptSigner(),
  };
}
