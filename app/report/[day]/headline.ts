import type { DailyReport } from "@/lib/calls-core";

const pct = (x: number | null) => (x == null ? "n/a" : `${Math.round(x * 100)}%`);

/** The one-line summary used in the page title, the share text and the card. Only graded calls are counted. */
export function headline(r: DailyReport): { title: string; line: string } {
  const hr = r.byVerdict["high-risk"];
  const ok = r.byVerdict["looks-ok"];
  const title = hr.graded
    ? `SolBuddy flagged ${hr.graded} token${hr.graded === 1 ? "" : "s"} high-risk on ${r.day}: ${hr.crashed} crashed within 24h`
    : `SolBuddy rug report ${r.day}`;
  const line = r.graded
    ? `High-risk calls crashed ${pct(hr.crashRate)} of the time, "looks OK" calls ${pct(ok.crashRate)}. ${r.graded} of ${r.calls} calls graded${r.pending ? " so far" : ""}.`
    : `${r.calls} calls made, none graded yet.`;
  return { title, line };
}
