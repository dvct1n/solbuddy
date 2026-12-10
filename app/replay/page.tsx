"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Attribution from "@/components/Attribution";
import Icon from "@/components/Icon";
import type { ReplayReport } from "@/lib/replay";

const fmtTime = (t: number) => new Date(t * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtPrice = (p: number) => (p >= 1 ? `$${p.toFixed(2)}` : `$${p.toPrecision(3)}`);

function Chart({ r }: { r: ReplayReport }) {
  const W = 800, H = 260, P = 30;
  const pts = r.points;
  if (pts.length < 2) return <p className="muted">Not enough history to draw a chart.</p>;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const maxP = Math.max(...pts.map((p) => p.price)), minP = Math.min(...pts.map((p) => p.price));
  // log scale so a 99% crash is still readable
  const ly = (p: number) => Math.log(Math.max(p, 1e-12));
  const x = (t: number) => P + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
  const y = (p: number) => H - P - ((ly(p) - ly(minP)) / Math.max(1e-9, ly(maxP) - ly(minP))) * (H - 2 * P);
  const color = { "looks-ok": "#30d158", "be-careful": "#ffd60a", "high-risk": "#ff453a" } as const;
  return (
    <svg viewBox={`0 0 ${W} ${H + 24}`} className="replay-chart" role="img" aria-label="Price history coloured by SolBuddy verdict">
      {pts.slice(1).map((p, i) => (
        <line key={i} x1={x(pts[i].t)} y1={y(pts[i].price)} x2={x(p.t)} y2={y(p.price)} stroke={color[p.verdict]} strokeWidth={2} />
      ))}
      {r.firstRed && (
        <g>
          <line x1={x(r.firstRed.t)} x2={x(r.firstRed.t)} y1={P / 2} y2={H - P} stroke="#ff453a" strokeDasharray="4 4" />
          <text x={x(r.firstRed.t) + 4} y={P / 2 + 10} fill="#ff453a" fontSize="12">SolBuddy turns red</text>
        </g>
      )}
      {r.crash && (
        <g>
          <line x1={x(r.crash.t)} x2={x(r.crash.t)} y1={P / 2} y2={H - P} stroke="#e8ecf7" strokeDasharray="2 4" />
          <text x={x(r.crash.t) + 4} y={P / 2 + 26} fill="#e8ecf7" fontSize="12">−{r.crash.dropPct.toFixed(0)}% crash</text>
        </g>
      )}
      <text x={P} y={H + 16} fill="#8e9ab8" fontSize="11">{fmtTime(t0)}</text>
      <text x={W - P} y={H + 16} fill="#8e9ab8" fontSize="11" textAnchor="end">{fmtTime(t1)}</text>
    </svg>
  );
}

function Replay() {
  const params = useSearchParams();
  const router = useRouter();
  const [input, setInput] = useState(params.get("token") ?? "");
  const [r, setR] = useState<ReplayReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function run(q: string) {
    if (!q.trim()) return;
    setLoading(true); setErr(null); setR(null);
    router.replace(`/replay?token=${encodeURIComponent(q.trim())}`);
    try {
      const res = await fetch(`/api/replay?token=${encodeURIComponent(q.trim())}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setR(j);
    } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  }
  useEffect(() => { const t = params.get("token"); if (t) run(t); /* eslint-disable-next-line */ }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="rewind" size={16} /> Rug Replay</span>
        <h1>Would SolBuddy have warned you?</h1>
        <p>Paste a token that crashed. SolBuddy replays its real hourly price history from CoinGecko and shows when our safety check would have turned red, compared to when the crash happened.</p>
        <form className="search glass" role="search" onSubmit={(e) => { e.preventDefault(); run(input); }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Token address" aria-label="Token address" />
          <button disabled={loading}>{loading ? "Replaying…" : "Replay"}</button>
        </form>
      </section>
      {err && <p className="error" role="alert">{err}</p>}
      {r && (
        <section className="card">
          <div className="token-head">
            {r.image && <img src={r.image} alt="" width={40} height={40} className="token-img" />}
            <h2>{r.name} <span className="muted">({r.symbol})</span></h2>
          </div>
          <p className="headline">
            {r.crash && r.leadHours != null
              ? `SolBuddy would have flagged ${r.symbol} as high-risk ${r.leadHours} hours before it crashed ${r.crash.dropPct.toFixed(0)}% from its peak.`
              : r.crash && r.firstRed
                ? `${r.symbol} crashed ${r.crash.dropPct.toFixed(0)}% before our rules turned red. Our check would have been too late here.`
                : r.crash
                  ? `${r.symbol} crashed ${r.crash.dropPct.toFixed(0)}%, and the replayable signals never turned red.`
                  : r.firstRed
                    ? `No crash of 70%+ in this history. SolBuddy flagged ${r.symbol} as high-risk at ${fmtTime(r.firstRed.t)}.`
                    : `No crash of 70%+ and no red flags in this history.`}
          </p>
          <Chart r={r} />
          <div className="stats">
            <div><span>Peak</span><b>{r.peak ? fmtPrice(r.peak.price) : "n/a"}</b></div>
            <div><span>Crash (−70% from peak)</span><b>{r.crash ? fmtTime(r.crash.t) : "none"}</b></div>
            <div><span>First red flag</span><b>{r.firstRed ? fmtTime(r.firstRed.t) : "none"}</b></div>
            <div><span>Price now</span><b>{r.priceNow != null ? fmtPrice(r.priceNow) : "n/a"}</b></div>
          </div>
          {r.firstRed && <p><b>Why it turned red:</b> {r.firstRed.reasons.join("; ")}.</p>}
          <p className="muted small">
            How this works: every hour of the pool&apos;s history ({r.pool.name}) is re-scored with the same rules as the live check, using
            what CoinGecko history allows: pool age, 24h price change and 24h volume at that hour. Mint/freeze authority and developer share are today&apos;s values.
            Liquidity and holder data have no hourly history, so they are left out of the replay.
          </p>
          <Attribution />
        </section>
      )}
    </>
  );
}

export default function ReplayPage() {
  return <Suspense><Replay /></Suspense>;
}
