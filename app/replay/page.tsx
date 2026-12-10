"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Attribution from "@/components/Attribution";
import Icon from "@/components/Icon";
import type { ReplayReport } from "@/lib/replay";
import ReplayChart, { fmtTime, fmtPrice } from "@/components/ReplayChart";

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
          <ReplayChart r={r} />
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
