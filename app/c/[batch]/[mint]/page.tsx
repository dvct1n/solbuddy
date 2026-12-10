import type { Metadata } from "next";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import ShareRow from "@/components/ShareRow";
import VerifyBatch from "@/components/VerifyBatch";
import { getCall } from "@/lib/calls";
import { OUTCOME_HOURS } from "@/lib/calls-core";
import { APP_URL, isLikelyMint } from "@/lib/constants";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ batch: string; mint: string }> };
const valid = (batch: string, mint: string) => /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(batch) && isLikelyMint(mint);
const fmt = (t: number) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { batch, mint } = await params;
  if (!valid(batch, mint)) return { title: "SolBuddy call" };
  const c = await getCall(batch, mint).catch(() => null);
  if (!c) return { title: "SolBuddy call" };
  const title = c.outcome
    ? `SolBuddy called $${c.call.symbol} ${c.call.verdict.replace("-", " ")} · ${OUTCOME_HOURS}h later: ${c.outcome.changePct == null ? (c.outcome.result === "no-data" ? "no data" : "no trades") : `${c.outcome.changePct.toFixed(0)}%`}`
    : `SolBuddy called $${c.call.symbol} ${c.call.verdict.replace("-", " ")} (score ${c.call.score})`;
  return { title, description: "A call committed on Solana before the outcome was known. Data provided by CoinGecko.", openGraph: { title }, twitter: { card: "summary_large_image", title } };
}

export default async function CallPage({ params }: Props) {
  const { batch, mint } = await params;
  if (!valid(batch, mint)) return <p className="error">Not a SolBuddy call.</p>;
  const c = await getCall(batch, mint);
  if (!c) return <p className="error">We have no call for this token in that batch.</p>;
  const { call, outcome, batch: b } = c;
  const receipt = b.receipt ? `https://solscan.io/tx/${b.receipt.signature}${b.receipt.cluster === "devnet" ? "?cluster=devnet" : ""}` : null;
  const url = `${APP_URL}/c/${batch}/${mint}`;
  const text = outcome
    ? `SolBuddy called $${call.symbol} ${call.verdict.replace("-", " ")} at ${fmt(call.at)}${b.receipt ? ", receipt on Solana" : ""}. ${OUTCOME_HOURS}h later: ${outcome.changePct == null ? (outcome.result === "no-data" ? "no data" : "no trades") : `${outcome.changePct.toFixed(0)}%`}.`
    : `SolBuddy just called $${call.symbol} ${call.verdict.replace("-", " ")} (score ${call.score}/100), committed on Solana. Check back in ${OUTCOME_HOURS}h.`;
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Proof-of-Call</span>
        <h1>SolBuddy called {call.symbol} <span className={`pill verdict-${call.verdict}`}>{call.verdict.replace("-", " ")}</span></h1>
        <p>Made at {fmt(call.at)}, when the token was brand new, and written on Solana before anyone knew how it would end.</p>
      </section>
      <section className={`card verdict-${call.verdict}`}>
        <div className="stats big">
          <div><span>Score at call</span><b>{call.score}/100</b></div>
          <div><span>Price at call</span><b>${call.priceUsd.toPrecision(3)}</b></div>
          <div><span>{OUTCOME_HOURS}h later</span><b className={(outcome?.changePct ?? 0) < 0 ? "down" : "up"}>{outcome ? (outcome.changePct == null ? (outcome.result === "no-data" ? "no data" : "no trades") : `${outcome.changePct >= 0 ? "+" : ""}${outcome.changePct.toFixed(0)}%`) : "pending"}</b></div>
          <div><span>Result</span><b>{outcome ? (outcome.result === "crashed" ? "Crashed" : outcome.result === "survived" ? "Survived" : outcome.result === "no-data" ? "No data" : "No trades") : `at ${fmt(call.at + OUTCOME_HOURS * 3600)}`}</b></div>
        </div>
        {call.reasons.length > 0 && <p><b>Why:</b> {call.reasons.join(", ")}.</p>}
        <p className="small">
          Batch <a href={`/api/calls?batch=${batch}`}>{batch}:00 UTC</a> · sha256 <code>{b.hash.slice(0, 12)}…</code>{" "}
          {receipt ? <a href={receipt} target="_blank" rel="noreferrer">receipt on Solana{b.receipt?.cluster === "devnet" ? " (devnet)" : ""} ↗</a> : "(not committed)"}{" "}
          <VerifyBatch id={batch} receipt={b.receipt} />
        </p>
        <ShareRow url={url} text={text} />
        <p><Link href={`/?token=${mint}`} className="button secondary">Check {call.symbol} now</Link> <Link href="/calls" className="button secondary">Full track record</Link></p>
        <Attribution />
      </section>
    </>
  );
}
