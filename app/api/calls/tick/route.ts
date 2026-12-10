import { NextRequest, NextResponse } from "next/server";
import { gradeDue, makeCalls, refreshBoard, retryReceipts } from "@/lib/calls";
import { hasPersistentStore } from "@/lib/store";
import { hasReceiptSigner } from "@/lib/receipt";
import { isTrustedGithubRun } from "@/lib/ghoidc";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Hourly Proof-of-Call run, triggered by GitHub Actions (.github/workflows/calls.yml), since Vercel Hobby cron
// only runs once a day. 1) grade calls whose 24h are up, 2) make this hour's calls and commit them on Solana.
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const secret = process.env.CRON_SECRET;
  const ok = (secret && bearer === secret) || (bearer.length > 100 && (await isTrustedGithubRun(bearer)));
  if (!ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Without a real store the track record would silently vanish, so refuse instead.
  if (!hasPersistentStore()) return NextResponse.json({ error: "UPSTASH_REDIS_REST_URL/TOKEN not set" }, { status: 503 });
  const graded = await gradeDue();
  const recommitted = await retryReceipts();
  const batch = await makeCalls();
  await refreshBoard();
  return NextResponse.json({
    graded,
    recommitted,
    batch: batch ? { id: batch.id, calls: batch.calls.length, hash: batch.hash, receipt: batch.receipt } : null,
    receipts: hasReceiptSigner(),
  });
}
