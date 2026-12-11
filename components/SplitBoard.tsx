"use client";
import { useCallback, useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import Icon from "./Icon";
import TxStatus from "./TxStatus";
import { useActionTx } from "./useActionTx";
import { pctText, vnd, type Paid, type Split } from "@/lib/split-core";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Network fee + priority fee + a USDC account for the receiver if they have none yet. */
const FEE_SOL = 0.003;

type Pay = { url: string; qr: string } | null;

const POLL_MS = 10_000;
const POLL_FOR_MS = 30 * 60_000;

export default function SplitBoard({ split, pay, initialPaid, focus, appUrl }: { split: Split; pay: Pay[]; initialPaid: Record<number, Paid>; focus: number | null; appUrl: string }) {
  const [paid, setPaid] = useState<Record<number, Paid>>(initialPaid);
  const others = split.people.map((_, i) => i).filter((i) => i !== split.payer);
  const allPaid = others.every((i) => paid[i]);

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`/api/split/${split.id}/status`, { cache: "no-store" });
      if (r.ok) setPaid((await r.json()).paid ?? {});
    } catch {
      /* the next poll tries again */
    }
  }, [split.id]);

  // Watch Solana for payments while the page is open and something is still unpaid.
  useEffect(() => {
    if (allPaid) return;
    const started = Date.now();
    refresh();
    const t = setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) return clearInterval(t);
      if (document.visibilityState === "visible") refresh();
    }, POLL_MS);
    return () => clearInterval(t);
  }, [allPaid, refresh]);

  const total = others.reduce((s, i) => s + split.people[i].usdc, 0);
  const got = others.filter((i) => paid[i]).reduce((s, i) => s + split.people[i].usdc, 0);
  const validFocus = focus != null && focus >= 0 && focus < split.people.length ? focus : null;
  const order = validFocus != null ? [validFocus, ...split.people.map((_, i) => i).filter((i) => i !== validFocus)] : split.people.map((_, i) => i);

  return (
    <section className="card">
      <div className="split-progress">
        <b>{others.filter((i) => paid[i]).length} of {others.length} paid</b>
        <span className="muted">${got.toFixed(2)} of ${total.toFixed(2)} USDC to {split.people[split.payer].name}</span>
        <div className="bar" aria-hidden><div style={{ width: `${total ? (got / total) * 100 : 0}%` }} /></div>
        <CopyButton text={`${appUrl}/split/${split.id}`} label="Copy bill link" />
      </div>
      <ul className="split-cards">
        {order.map((i) => (
          <PersonCard key={i} split={split} i={i} pay={pay[i]} paid={paid[i]} focused={i === validFocus} appUrl={appUrl} onPaid={refresh} />
        ))}
      </ul>
    </section>
  );
}

function PersonCard({ split, i, pay, paid, focused, appUrl, onPaid }: { split: Split; i: number; pay: Pay; paid?: Paid; focused: boolean; appUrl: string; onPaid: () => void }) {
  const p = split.people[i];
  const tx = useActionTx();
  const { connection } = useConnection();
  const isPayer = i === split.payer;

  /**
   * Checks the connected wallet's own balance (nobody else's) before building the payment, so a short wallet gets a
   * plain message. The server never answers balance questions. If this read fails, the wallet app's own check speaks.
   */
  async function precheck(wallet: string): Promise<string | null> {
    if (wallet === split.people[split.payer].wallet) return "This wallet is the one that paid the bill, so it has nothing to send.";
    try {
      const pk = new PublicKey(wallet);
      const [lamports, accs] = await Promise.all([connection.getBalance(pk), connection.getParsedTokenAccountsByOwner(pk, { mint: new PublicKey(USDC_MINT) })]);
      const usdc = accs.value.reduce((s, a) => s + Number((a.account.data as any).parsed?.info?.tokenAmount?.uiAmountString ?? 0), 0);
      if (usdc + 1e-9 < p.usdc) return `Your wallet has $${usdc.toFixed(2)} USDC. This share needs $${p.usdc.toFixed(2)} USDC. Add USDC first.`;
      if (lamports / 1e9 < FEE_SOL) return `Your wallet has ${(lamports / 1e9).toFixed(4)} SOL. Solana needs about ${FEE_SOL} SOL for the network fee. Add a little SOL first.`;
    } catch {
      /* no answer from the RPC: let the wallet app simulate it */
    }
    return null;
  }

  useEffect(() => {
    if (tx.status.state === "done") onPaid();
  }, [tx.status.state, onPaid]);

  return (
    <li className={`split-card${focused ? " focused" : ""}${paid ? " is-paid" : ""}`} id={`p${i}`}>
      <div className="split-card-head">
        <div>
          <b className="split-who">{p.name}</b> {focused && <span className="chip-mini">your share</span>}
          <div className="muted small mono">{p.wallet.slice(0, 4)}…{p.wallet.slice(-4)}</div>
        </div>
        <span className={`split-week ${p.pct7d == null ? "" : p.pct7d >= 0 ? "up" : "down"}`} title="This wallet's 7-day change">
          {pctText(p.pct7d)} <span className="muted small">this week</span>
        </span>
      </div>
      <div className="split-amounts">
        <span><span className="muted small">Share</span><b>{p.sharePct.toFixed(1)}%</b></span>
        <span><span className="muted small">VND</span><b>{vnd(p.shareVnd)}</b></span>
        <span><span className="muted small">USDC</span><b>{isPayer ? "—" : `$${p.usdc.toFixed(2)}`}</b></span>
      </div>
      {isPayer ? (
        <p className="split-status ok"><Icon name="ok" size={16} /> Paid the bill. Receives everyone's USDC.</p>
      ) : paid ? (
        <p className="split-status ok">
          <Icon name="ok" size={16} /> Paid ${p.usdc.toFixed(2)} USDC.{" "}
          <a href={`https://solscan.io/tx/${paid.sig}`} target="_blank" rel="noreferrer">View on Solscan</a>
        </p>
      ) : (
        pay && (
          <>
            <div className="split-actions">
              <button disabled={tx.status.state === "working"} onClick={() => tx.run(`/api/actions/split?id=${split.id}&p=${i}`, { building: "Preparing the payment…", failed: "The payment failed on Solana. No USDC was sent; only the network fee was used.", precheck })}>
                {tx.connected ? `Pay $${p.usdc.toFixed(2)} USDC` : "Connect wallet to pay"}
              </button>
              <a className="button secondary" href={pay.url}>Open in wallet app</a>
              <CopyButton text={`${appUrl}/split/${split.id}?p=${i}`} label={`Copy ${p.name}'s link`} />
            </div>
            <TxStatus status={tx.status} />
            <details className="split-qr" open={focused}>
              <summary>Show Solana Pay QR</summary>
              <div className="split-qr-box" dangerouslySetInnerHTML={{ __html: pay.qr }} />
              <p className="muted small">Scan with Phantom, Solflare or any Solana Pay wallet. Waiting for payment…</p>
            </details>
          </>
        )
      )}
    </li>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1800);
        } catch {
          window.prompt("Copy this link", text);
        }
      }}
    >
      <Icon name="copy" size={16} /> {done ? "Copied" : label}
    </button>
  );
}
