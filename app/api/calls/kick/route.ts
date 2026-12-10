import { after, NextResponse } from "next/server";
import { lastRun, runDue, runTick } from "@/lib/tick";
import { hasPersistentStore } from "@/lib/store";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Public trigger for the hourly run, so it doesn't depend on GitHub's scheduler alone. Safe to call by anyone, any
// number of times: it only starts a run when one is due (this hour has no batch yet, or the last run was 50+ minutes
// ago), one run at a time, and every step of a run is idempotent. Answers at once; the run continues after the response.
async function kick() {
  if (!hasPersistentStore()) return NextResponse.json({ error: "store not configured" }, { status: 503 });
  const due = await runDue();
  if (due) {
    after(async () => {
      try {
        await runTick();
      } catch (e) {
        console.error("kick run failed", e instanceof Error ? e.message : e);
      }
    });
  }
  return NextResponse.json({ started: due, lastRun: await lastRun() }, { headers: { "cache-control": "no-store" } });
}

export const GET = kick;
export const POST = kick;
