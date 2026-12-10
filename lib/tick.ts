import "server-only";
// The hourly Proof-of-Call + Beat the Bot run, shared by the authenticated trigger (GitHub Actions) and the public,
// throttled one (/api/calls/kick, pinged by visitors and an external cron), so the record keeps going even when one
// trigger misses.
import { commitModel, gradeDue, loadBatches, makeCalls, refreshBoard, retryReceipts } from "./calls";
import { batchId } from "./calls-core";
import { commitRounds, gradeRounds, refreshGame } from "./game";
import { hget, hset, tryLock } from "./store";
import { hasReceiptSigner } from "./receipt";

const META = "solbuddy:tick:meta"; // "last" -> unix seconds of the last finished run
/** A run takes well under this; overlapping runs skip instead of doing the work twice. */
const RUN_LOCK_SECONDS = 290;

export async function lastRun(): Promise<number> {
  return Number(await hget(META, "last").catch(() => null)) || 0;
}

/**
 * Whether a run is due now: this hour has no batch yet (from 5 minutes past, so CoinGecko's lists have moved), or the
 * last run was 50+ minutes ago (grading, receipts and rounds still need runs in hours that call nothing).
 */
export async function runDue(now = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const last = await lastRun();
  if (now - last >= 50 * 60) return true;
  const minute = Math.floor((now % 3600) / 60);
  return minute >= 5 && Math.floor(last / 3600) < Math.floor(now / 3600) && !(await hget("solbuddy:calls:batches", batchId(now)));
}

export type TickResult = Record<string, unknown> | null;

/** Run once. Returns null when another run holds the lock. */
export async function runTick(): Promise<TickResult> {
  if (!(await tryLock("solbuddy:tick:lock", RUN_LOCK_SECONDS))) return null;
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
  await hset(META, "last", String(Math.floor(Date.now() / 1000)));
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
