import type { ReplayReport } from "@/lib/replay";

export const fmtTime = (t: number) => new Date(t * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const fmtPrice = (p: number) => (p >= 1 ? `$${p.toFixed(2)}` : `$${p.toPrecision(3)}`);

export default function ReplayChart({ r }: { r: Pick<ReplayReport, "points" | "firstRed" | "redBeforeCrash" | "crash"> }) {
  const W = 800, H = 260, P = 30;
  const pts = r.points;
  if (pts.length < 2) return <p className="muted">Not enough history to draw a chart.</p>;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const maxP = Math.max(...pts.map((p) => p.price)), minP = Math.min(...pts.map((p) => p.price));
  // log scale so a 99% crash is still readable
  const ly = (p: number) => Math.log(Math.max(p, 1e-12));
  const x = (t: number) => P + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
  const y = (p: number) => H - P - ((ly(p) - ly(minP)) / Math.max(1e-9, ly(maxP) - ly(minP))) * (H - 2 * P);
  const red = r.redBeforeCrash ?? r.firstRed;
  const color = { "looks-ok": "var(--ok)", "be-careful": "var(--warn)", "high-risk": "var(--bad)" } as const;
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} className="replay-chart" role="img" aria-label="Price history coloured by SolBuddy verdict">
      {pts.slice(1).map((p, i) => (
        <line key={i} x1={x(pts[i].t)} y1={y(pts[i].price)} x2={x(p.t)} y2={y(p.price)} style={{ stroke: color[p.verdict] }} strokeWidth={2} />
      ))}
      {red && (
        <g>
          <line x1={x(red.t)} x2={x(red.t)} y1={P / 2} y2={H - P} style={{ stroke: "var(--bad)" }} strokeDasharray="4 4" />
          <text x={x(red.t) + 4} y={P / 2 + 10} style={{ fill: "var(--bad)" }} fontSize="12">{r.redBeforeCrash ? "Red until the crash" : "SolBuddy turns red"}</text>
        </g>
      )}
      {r.crash && (
        <g>
          <line x1={x(r.crash.t)} x2={x(r.crash.t)} y1={P / 2} y2={H - P} style={{ stroke: "var(--text)" }} strokeDasharray="2 4" />
          <text x={x(r.crash.t) + 4} y={P / 2 + 26} style={{ fill: "var(--text)" }} fontSize="12">−{r.crash.dropPct.toFixed(0)}% crash</text>
        </g>
      )}
      <text x={P} y={H + 16} style={{ fill: "var(--text-3)" }} fontSize="11">{fmtTime(t0)}</text>
      <text x={W - P} y={H + 16} style={{ fill: "var(--text-3)" }} fontSize="11" textAnchor="end">{fmtTime(t1)}</text>
    </svg>
  );
}

