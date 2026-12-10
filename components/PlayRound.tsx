"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import bs58 from "bs58";
import { useWallet } from "@solana/wallet-adapter-react";
import { botPick, pickMessage, type Entry, type Guess } from "@/lib/game-core";

const WalletMultiButton = dynamic(async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton, { ssr: false });

export type RoundToken = { mint: string; symbol: string; score: number; verdict: "looks-ok" | "be-careful" | "high-risk"; liquidityUsd: number | null; priceUsd: number; source?: "new" | "trending"; reasons: string[] };

const price = (x: number) => (x >= 1 ? `$${x.toFixed(2)}` : `$${x.toPrecision(3)}`);
const usd = (x: number | null) => (x == null ? "n/a" : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}K` : `$${x.toFixed(0)}`);

export default function PlayRound({ round, closesAt, tokens }: { round: string; closesAt: number; tokens: RoundToken[] }) {
  const { publicKey, signMessage } = useWallet();
  const wallet = publicKey?.toBase58() ?? null;
  const [picks, setPicks] = useState<Record<string, Guess>>({});
  const [entry, setEntry] = useState<Entry | null>(null);
  const [state, setState] = useState<"idle" | "signing" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(() => closesAt - Math.floor(Date.now() / 1000));
  const mints = useMemo(() => tokens.map((t) => t.mint), [tokens]);

  useEffect(() => {
    const t = setInterval(() => setLeft(closesAt - Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, [closesAt]);

  useEffect(() => {
    setEntry(null);
    if (!wallet) return;
    fetch(`/api/play?round=${round}&wallet=${wallet}`).then((r) => r.json()).then((j) => j.entry && setEntry(j.entry)).catch(() => {});
  }, [wallet, round]);

  const done = Object.keys(picks).length === tokens.length;
  const closed = left <= 0;

  async function submit() {
    if (!wallet || !signMessage) return;
    setState("signing");
    setError(null);
    try {
      const sig = await signMessage(new TextEncoder().encode(pickMessage(round, wallet, mints, picks)));
      const res = await fetch("/api/play", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ round, wallet, picks, signature: bs58.encode(sig) }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not save your picks");
      setEntry(j.entry);
      setState("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Signing was cancelled");
      setState("error");
    }
  }

  const mm = Math.max(0, Math.floor(left / 60));
  const shown = entry?.picks ?? picks;

  return (
    <div className="play">
      <div className="play-head">
        <div>
          <span className="muted small">Round</span>
          <b>{round.replace("T", " ")}:00 UTC</b>
        </div>
        <div className={`play-timer${closed ? " closed" : ""}`}>{closed ? "Closed" : `${Math.floor(mm / 60) ? `${Math.floor(mm / 60)}h ` : ""}${mm % 60}m left to play`}</div>
      </div>

      <ul className="play-list">
        {tokens.map((t) => {
          const mine = shown[t.mint];
          const bot = botPick(t);
          return (
            <li key={t.mint}>
              <div className="play-token">
                <Link href={`/c/${round}/${t.mint}`}><b>${t.symbol.replace(/^\$/, "")}</b></Link>
                {t.source === "trending" && <span className="src-tag">trending</span>}
                <span className="muted small">{price(t.priceUsd)} · liquidity {usd(t.liquidityUsd)}</span>
                <span className="muted small">{t.reasons.slice(0, 3).join(" · ") || "No red flags found"}</span>
              </div>
              <div className="play-choice" role="group" aria-label={`Your call on ${t.symbol}`}>
                {(["C", "S"] as Guess[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    className={`pick pick-${g}${mine === g ? " on" : ""}`}
                    aria-pressed={mine === g}
                    disabled={Boolean(entry) || closed}
                    onClick={() => setPicks({ ...picks, [t.mint]: g })}
                  >
                    {g === "C" ? "Crash" : "Survive"}
                  </button>
                ))}
              </div>
              {entry && (
                <div className={`play-bot ${bot === mine ? "same" : "diff"}`}>
                  SolBuddy: <b>{bot === "C" ? "Crash" : "Survive"}</b> <span className="muted small">(score {t.score})</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {entry ? (
        <div className="play-done">
          <p>
            <b>Locked in.</b> Your signed picks go on Solana when the round closes. Results in 24 hours, from CoinGecko prices.
          </p>
          <Link className="button" href={`/play/${round}/${entry.wallet}`}>Your result page</Link>
        </div>
      ) : !wallet ? (
        <div className="play-done"><p>Connect a wallet to sign your picks. It costs nothing: you sign a message, not a transaction.</p><WalletMultiButton /></div>
      ) : (
        <div className="play-done">
          <button type="button" className="button" disabled={!done || closed || state === "signing" || !signMessage} onClick={submit}>
            {state === "signing" ? "Check your wallet…" : done ? "Sign and lock my picks" : `Pick all ${tokens.length} tokens`}
          </button>
          {!signMessage && <p className="small muted">This wallet can&apos;t sign messages.</p>}
          {error && <p className="error small">{error}</p>}
        </div>
      )}
    </div>
  );
}
