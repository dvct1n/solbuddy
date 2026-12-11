import { redirect } from "next/navigation";
import { latestReportDay } from "@/lib/calls";

export const dynamic = "force-dynamic";

/** /report always opens the newest day that has graded calls. */
export default async function ReportIndex() {
  const day = await latestReportDay().catch(() => null);
  redirect(`/report/${day ?? new Date(Date.now() - 86400_000).toISOString().slice(0, 10)}`);
}
