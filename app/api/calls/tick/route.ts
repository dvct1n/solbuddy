import { NextRequest, NextResponse } from "next/server";
import { lastRun, runDue, runTick } from "@/lib/tick";
import { hasPersistentStore } from "@/lib/store";
import { isTrustedGithubRun } from "@/lib/ghoidc";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Hourly Proof-of-Call run, triggered by GitHub Actions (.github/workflows/calls.yml), since Vercel Hobby cron
// only runs once a day. Same rule as the public /api/calls/kick: one run per clock hour, so two triggers never double
// the work (or a failing call's grading attempts). Add ?force=1 to run anyway (manual dispatch).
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
  if (req.nextUrl.searchParams.get("force") !== "1" && !(await runDue())) {
    return NextResponse.json({ skipped: "already ran this hour (or before minute 5)", lastRun: await lastRun() });
  }
  const r = await runTick();
  return r ? NextResponse.json(r) : NextResponse.json({ skipped: "another run is in progress" }, { status: 202 });
}
