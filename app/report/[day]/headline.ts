import type { DailyReport } from "@/lib/calls-core";

const pct = (x: number | null) => `${Math.round((x ?? 0) * 100)}%`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Status of every call of the day, so the numbers always add up to the calls made. */
export function statusLine(r: DailyReport): string {
  const parts = [`${r.graded} graded`];
  if (r.noTrades) parts.push(`${r.noTrades} with no trades`);
  if (r.noData) parts.push(`${r.noData} with no data`);
  if (r.pending) parts.push(`${r.pending} pending`);
  return `${plural(r.calls, "call", "calls")}: ${parts.join(", ")}`;
}

/** The summary used in the page title, the share text and the card. Rates only ever use graded calls. */
export function headline(r: DailyReport): { title: string; line: string } {
  const hr = r.byVerdict["high-risk"];
  const ok = r.byVerdict["looks-ok"];
  const flagged = r.made["high-risk"];
  let title = `SolBuddy rug report ${r.day}`;
  if (flagged) {
    title = `SolBuddy flagged ${plural(flagged, "token", "tokens")} high-risk on ${r.day}`;
    if (hr.graded) title += `: ${hr.crashed} of ${hr.graded} graded crashed within 24h`;
    else title += ": none graded yet";
  }
  const rates: string[] = [];
  if (hr.graded) rates.push(`high-risk calls crashed ${pct(hr.crashRate)} of the time`);
  if (ok.graded) rates.push(`"looks OK" calls ${pct(ok.crashRate)}`);
  const rateText = rates.length ? `${rates.join(", ")}. `.replace(/^./, (c) => c.toUpperCase()) : "";
  return { title, line: `${rateText}${statusLine(r)}.` };
}
