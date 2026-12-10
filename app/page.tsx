"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import SafetyCard from "@/components/SafetyCard";
import TxStatus from "@/components/TxStatus";
import { useActionTx } from "@/components/useActionTx";
import type { SafetyReport } from "@/lib/safety";
import { APP_URL, EXAMPLES, blinkUrl } from "@/lib/constants";
import ShareRow from "@/components/ShareRow";
import { logCheck } from "@/components/checkLog";

function Checker() {
  const params = useSearchParams();
  const router = useRouter();
  const [input, setInput] = useState(params.get("token") ?? "");
  const [report, setReport] = useState<SafetyReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [amount, setAmount] = useState("0.1");
  const tx = useActionTx();

  async function check(q: string) {
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    setReport(null);
    router.replace(`/?token=${encodeURIComponent(q.trim())}`);
    try {
      const res = await fetch(`/api/safety?token=${encodeURIComponent(q.trim())}`);
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setReport(j);
      logCheck({ mint: j.address, symbol: j.symbol, verdict: j.verdict, score: j.score });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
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
      <section className="hero">
        <h1>Check a token before you buy it.</h1>
        <p>
          Paste a Solana token address or symbol. SolBuddy reads live CoinGecko onchain data and tells you, in plain
          words, whether it looks safe.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            check(input);
          }}
          className="search"
        >
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Token address or symbol, e.g. JUP" />
          <button disabled={loading}>{loading ? "Checking…" : "Check"}</button>
        </form>
        <p className="examples">
          Try:{" "}
          {EXAMPLES.map((ex) => (
            <button key={ex.mint} className="chip" onClick={() => { setInput(ex.mint); check(ex.mint); }}>
              {ex.symbol}
            </button>
          ))}
        </p>
      </section>

      {error && <p className="error">{error}</p>}

      {report && (
        <>
          <SafetyCard r={report} />
          <section className="card">
            <h3>Buy {report.symbol}</h3>
            {report.verdict === "high-risk" ? (
              <p className="error">
                SolBuddy won't build a swap for a high-risk token. If you still want it, you're on your own.
              </p>
            ) : (
              <>
                <div className="row">
                  <input type="number" min="0.001" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  <span>SOL</span>
                  <button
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
            <h4>Ask SolBuddy: share this check</h4>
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

export default function Home() {
  return (
    <Suspense>
      <Checker />
    </Suspense>
  );
}
