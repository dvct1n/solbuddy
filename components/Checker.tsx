"use client";
import { useEffect, useRef, useState } from "react";
import { getJson } from "./friendly";
import { useRouter, useSearchParams } from "next/navigation";
import SafetyCard from "./SafetyCard";
import TxStatus from "./TxStatus";
import { useActionTx } from "./useActionTx";
import type { SafetyReport } from "@/lib/safety";
import { APP_URL, EXAMPLES, blinkUrl } from "@/lib/constants";
import ShareRow from "./ShareRow";
import Icon from "./Icon";
import { logCheck } from "./checkLog";

export default function Checker() {
  const params = useSearchParams();
  const router = useRouter();
  const [input, setInput] = useState(params.get("token") ?? "");
  const [report, setReport] = useState<SafetyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [amount, setAmount] = useState("0.1");
  const tx = useActionTx();
  const last = useRef<{ q: string; ctl: AbortController } | null>(null);

  async function check(q: string) {
    if (!q.trim()) return;
    // A newer check replaces an older one, so a slow answer can never overwrite the token you asked about last.
    last.current?.ctl.abort();
    const ctl = new AbortController();
    last.current = { q: q.trim(), ctl };
    setLoading(true);
    setError(null);
    setReport(null);
    router.replace(`/?token=${encodeURIComponent(q.trim())}#check`, { scroll: false });
    try {
      const j = await getJson<SafetyReport>(`/api/safety?token=${encodeURIComponent(q.trim())}`, { signal: ctl.signal });
      if (ctl.signal.aborted) return;
      setReport(j);
      logCheck({ mint: j.address, symbol: j.symbol, verdict: j.verdict, score: j.score });
    } catch (e) {
      if (ctl.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      if (!ctl.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    const t = params.get("token");
    if (t) check(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const blink = report ? blinkUrl(`/api/actions/swap?mint=${report.address}`) : "";

  return (
    <>
      <section id="check" className="check-tool">
        <h2 className="section-title">Check any Solana token</h2>
        <p className="muted">Paste a token address or a symbol. Results come from live CoinGecko onchain data.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            check(input);
          }}
          className="search glass"
          role="search"
        >
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Token address or symbol, e.g. JUP" aria-label="Token address or symbol" />
          <button disabled={loading}><Icon name="search" size={18} /> {loading ? "Checking…" : "Check"}</button>
        </form>
        <p className="examples">
          <span>Try</span>
          {EXAMPLES.map((ex) => (
            <button key={ex.mint} className="chip" onClick={() => { setInput(ex.mint); check(ex.mint); }}>
              {ex.symbol}
            </button>
          ))}
        </p>
      </section>

      {error && (
        <div className="error-box" role="alert">
          <p>{error}</p>
          {last.current && <button className="secondary" onClick={() => check(last.current!.q)}>Try again</button>}
        </div>
      )}
      {loading && <SafetySkeleton />}


      {report && (
        <>
          <SafetyCard r={report} />
          <section className="card">
            <h3><Icon name="swap" size={20} /> Buy {report.symbol}</h3>
            {report.verdict === "high-risk" ? (
              <p className="error" role="alert">
                SolBuddy won't build a swap for a high-risk token. If you still want it, you're on your own.
              </p>
            ) : (
              <>
                <div className="row">
                  <label style={{ flex: 1 }}>
                    Amount in SOL
                    <input type="number" min="0.001" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </label>
                  <button
                    style={{ alignSelf: "flex-end" }}
                    disabled={tx.status.state === "working"}
                    onClick={() => tx.run(`/api/actions/swap?mint=${report.address}&amount=${amount}`)}
                  >
                    {tx.connected ? `Swap for ${report.symbol}` : "Connect wallet to swap"}
                  </button>
                </div>
                <p className="muted small">Best route found by Jupiter, 1% max slippage. You approve the exact transaction in your wallet.</p>
                <TxStatus status={tx.status} />
              </>
            )}
            <h4 style={{ display: "flex", alignItems: "center", gap: 8 }}><Icon name="share" size={18} /> Ask SolBuddy: share this check</h4>
            <p className="muted small">
              Reply to a shill tweet with this link. It shows the safety score, and on X it unfurls as a Blink with a buy
              button. <a href={blink} target="_blank" rel="noreferrer">Open the Blink</a>
            </p>
            <ShareRow
              url={`${APP_URL}/t/${report.address}`}
              text={`Asked SolBuddy about $${report.symbol}: ${report.score}/100 (${report.verdict.replace("-", " ")}).`}
            />
          </section>
        </>
      )}
    </>
  );
}

/** Placeholder with the shape of the result card, shown while CoinGecko data loads. */
function SafetySkeleton() {
  return (
    <section className="card skeleton" aria-busy="true" aria-label="Checking the token">
      <div className="sk-row"><span className="sk sk-circle" /><span className="sk sk-line" style={{ width: "40%" }} /><span className="sk sk-score" /></div>
      <span className="sk sk-line" style={{ width: "85%" }} />
      <span className="sk sk-line" style={{ width: "60%" }} />
      <div className="sk-grid">{Array.from({ length: 6 }, (_, i) => <span key={i} className="sk sk-box" />)}</div>
      <p className="muted small">Reading live CoinGecko onchain data…</p>
    </section>
  );
}
