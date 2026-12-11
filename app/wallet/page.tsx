"use client";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import Attribution from "@/components/Attribution";
import type { Digest } from "@/lib/digest";
import ShareRow from "@/components/ShareRow";
import Icon from "@/components/Icon";
import { avoidedThisWeek, type CheckLogEntry } from "@/components/checkLog";
import { APP_URL } from "@/lib/constants";
import { getJson } from "@/components/friendly";

/** A large public wallet with many tokens, so anyone can see a real digest without connecting a wallet. */
const DEMO_WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;

function fmt(n: number | null | undefined) {
  if (n == null) return "n/a";
  return n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: n < 1 ? 4 : 2 });
}

function WalletDigest() {
  const params = useSearchParams();
  const { publicKey } = useWallet();
  const [address, setAddress] = useState(params.get("address") ?? "");
  const [d, setD] = useState<Digest | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [avoided, setAvoided] = useState<CheckLogEntry[]>([]);

  useEffect(() => {
    if (!address && publicKey) setAddress(publicKey.toBase58());
  }, [publicKey, address]);

  async function load(a: string) {
    if (!a.trim()) return;
    setAddress(a.trim());
    setLoading(true);
    setErr(null);
    setD(null);
    try {
      const goal = typeof window !== "undefined" ? localStorage.getItem("solbuddy:piggy") : null;
      const g = goal ? JSON.parse(goal) : null;
      const qs = new URLSearchParams({ wallet: a.trim() });
      if (g) {
        qs.set("pmint", g.mint); qs.set("psymbol", g.symbol); qs.set("pname", g.name);
        qs.set("ptarget", String(g.targetUsd)); qs.set("pweekly", String(g.weeklyUsd));
      }
      const j = await getJson<Digest>(`/api/digest?${qs}`, undefined, 45_000);
      setD(j);
      setAvoided(avoidedThisWeek(new Set((j as Digest).lines.map((l) => l.mint))));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (params.get("address")) load(params.get("address")!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="chart" size={16} /> My week</span>
        <h1>How did my wallet do this week?</h1>
        <p>A plain-language summary of any Solana wallet: value, weekly change, what helped, what hurt, and which tokens look risky. Read-only, no signature needed.</p>
        <form className="search glass" role="search" onSubmit={(e) => { e.preventDefault(); load(address); }}>
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Wallet address" aria-label="Solana wallet address" />
          <button disabled={loading || !address}>{loading ? "Reading…" : "Show my week"}</button>
        </form>
        <p className="examples">
          <span>No wallet handy?</span>
          <button type="button" className="chip" disabled={loading} onClick={() => load(DEMO_WALLET)}>Try a demo wallet</button>
          {publicKey && address !== publicKey.toBase58() && (
            <button type="button" className="chip" disabled={loading} onClick={() => load(publicKey.toBase58())}>Use my connected wallet</button>
          )}
        </p>
      </section>
      {err && (
        <div className="error-box" role="alert">
          <p>{err}</p>
          <button className="secondary" onClick={() => load(address)}>Try again</button>
        </div>
      )}
      {loading && (
        <section className="card skeleton" aria-busy="true" aria-label="Reading the wallet">
          <div className="sk-grid">{Array.from({ length: 2 }, (_, i) => <span key={i} className="sk sk-box" />)}</div>
          <span className="sk sk-line" style={{ width: "70%" }} />
          <span className="sk sk-line" style={{ width: "50%" }} />
          {Array.from({ length: 4 }, (_, i) => <span key={i} className="sk sk-line" style={{ width: "100%" }} />)}
          <p className="muted small">Reading balances from Solana and prices from CoinGecko…</p>
        </section>
      )}
      {d && d.lines.length === 0 && d.unpricedCount === 0 && d.totalUsd === 0 && (
        <section className="card">
          <h3>This wallet is empty</h3>
          <p className="muted">We found no SOL or tokens in it. Send it a little SOL, or <a href="/">check a token</a> before you buy your first one.</p>
        </section>
      )}
      {d && (d.lines.length > 0 || d.unpricedCount > 0 || d.totalUsd > 0) && (
        <section className="card">
          <div className="stats big">
            <div><span>Wallet value</span><b>{fmt(d.totalUsd)}</b></div>
            <div><span>7-day change</span>
              <b className={d.change7dUsd != null && d.change7dUsd < 0 ? "down" : "up"}>
                {d.change7dUsd == null ? "n/a" : `${d.change7dUsd >= 0 ? "+" : ""}${fmt(d.change7dUsd)} (${d.change7dPct!.toFixed(1)}%)`}
              </b>
            </div>
          </div>
          <div className="health">
            <div className={`grade grade-${d.health.grade}`}>{d.health.grade}</div>
            <div>
              <b>Wallet health {d.health.score}/100</b>
              {d.health.checkedPct < 100 && <span className="muted small"> · {d.health.checkedPct}% of value safety-checked</span>}
              <ul>{d.health.reasons.map((r, i) => <li key={i}>{r.text}</li>)}</ul>
            </div>
          </div>
          <ul className="summary">{d.summary.map((s, i) => <li key={i}>{s}</li>)}</ul>
          {d.piggy && (
            <div className="piggy-bar">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon name="piggy" size={18} /> {d.piggy.goal.name}</span>
              <div className="bar"><div style={{ width: `${d.piggy.progressPct}%` }} /></div>
              <span>{fmt(d.piggy.savedUsd)} / {fmt(d.piggy.goal.targetUsd)}</span>
            </div>
          )}
          {d.lines.length === 0 && (
            <p className="muted small">Nothing worth $0.50 or more with a market price, so there is no token table this week.</p>
          )}
          {d.lines.length > 0 && <div className="table-wrap"><table className="holdings">
            <thead><tr><th>Token</th><th>Amount</th><th>Value</th><th>7d</th><th>Safety</th></tr></thead>
            <tbody>
              {d.lines.map((l) => (
                <tr key={l.mint}>
                  <td>{l.image && <img src={l.image} alt="" width={20} height={20} />} {l.symbol}</td>
                  <td>{l.amount.toLocaleString(undefined, { maximumFractionDigits: 4 })}</td>
                  <td>{fmt(l.valueUsd)}</td>
                  <td className={l.change7dPct != null && l.change7dPct < 0 ? "down" : "up"}>
                    {l.change7dPct == null ? "new" : `${l.change7dPct.toFixed(1)}%`}
                  </td>
                  <td>
                    <a href={`/?token=${l.mint}`}>
                      {l.risk ? (
                        <span className={`pill verdict-${l.risk.verdict}`}>
                          {l.risk.verdict === "high-risk" ? "Risky" : l.risk.verdict === "be-careful" ? "Careful" : "OK"}
                        </span>
                      ) : (
                        <span className="pill">Not checked</span>
                      )}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>}
          <p className="muted small">7-day change assumes you held the same amounts all week (from hourly CoinGecko pool prices, exactly 7 days back).</p>
          <h3><Icon name="gift" size={20} /> Your weekly Wrapped</h3>
          <p className="muted small">
            {avoided.length
              ? `On this device you checked ${avoided.length} high-risk token(s) this week and don't hold them: ${avoided.map((a) => a.symbol).join(", ")}. Nice save.`
              : "High-risk tokens you check on this device and don't buy show up here."}
            {" "}The share card below only uses live wallet data.
          </p>
          <img className="wrapped" src={`/api/card?wallet=${d.wallet}`} alt="Weekly wallet card" />
          <ShareRow
            url={`${APP_URL}/w/${d.wallet}`}
            text={`My Solana wallet got a ${d.health.grade} (${d.health.score}/100) on SolBuddy this week.`}
          />
          {BOT && (
            <a className="button" href={`https://t.me/${BOT}?start=${d.wallet}`} target="_blank" rel="noreferrer">
              <Icon name="send" size={18} /> Send me this every Monday on Telegram
            </a>
          )}
          <Attribution at={d.generatedAt} />
        </section>
      )}
    </>
  );
}

export default function WalletPage() {
  return <Suspense><WalletDigest /></Suspense>;
}
