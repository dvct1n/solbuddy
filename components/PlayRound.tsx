"use client";
import { getJson, walletError } from "./friendly";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import bs58 from "bs58";
import { useWallet } from "@solana/wallet-adapter-react";
import { botPick, hourLabel, nextHour, pickMessage, type Entry, type Guess } from "@/lib/game-core";

const WalletMultiButton = dynamic(async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton, { ssr: false });

export type RoundToken = { mint: string; symbol: string; score: number; verdict: "looks-ok" | "be-careful" | "high-risk"; liquidityUsd: number | null; priceUsd: number; source?: "new" | "trending"; reasons: string[]; launch?: number };

const price = (x: number) => (x >= 1 ? `$${x.toFixed(2)}` : `$${x.toPrecision(3)}`);
const usd = (x: number | null) => (x == null ? "n/a" : x >= 1e6 ? `$${(x / 1e6).toFixed(1)}M` : x >= 1e3 ? `$${(x / 1e3).toFixed(0)}K` : `$${x.toFixed(0)}`);

type MyEntry = Pick<Entry, "wallet" | "at" | "start"> & { picks?: Entry["picks"]; hidden?: boolean };
const saved = (round: string, wallet: string) => `solbuddy:picks:${round}:${wallet}`;

export default function PlayRound({ round, closesAt, tokens, serverNow }: { round: string; closesAt: number; tokens: RoundToken[]; serverNow: number }) {
  const { publicKey, signMessage } = useWallet();
  const wallet = publicKey?.toBase58() ?? null;
  const [picks, setPicks] = useState<Record<string, Guess>>({});
  const [entry, setEntry] = useState<MyEntry | null>(null);
  // Offset between this device's clock and the server's, so the signed grading hour is the one the server expects.
  const [skew] = useState(() => serverNow - Math.floor(Date.now() / 1000));
  const nowS = () => Math.floor(Date.now() / 1000) + skew;
  const [start, setStart] = useState(() => nextHour(serverNow + 60));
  const [state, setState] = useState<"idle" | "signing" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(() => closesAt - Math.floor(Date.now() / 1000));
  const mints = useMemo(() => tokens.map((t) => t.mint), [tokens]);

  useEffect(() => {
    const t = setInterval(() => {
      setLeft(closesAt - nowS());
      setStart(nextHour(nowS() + 60));
    }, 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closesAt]);

  useEffect(() => {
    setEntry(null);
    if (!wallet) return;
    fetch(`/api/play?round=${round}&wallet=${wallet}`).then((r) => r.json()).then((j) => {
      if (!j.entry) return;
      // While the round is open the server never returns picks (to anyone); this browser remembers its own.
      let picks = j.entry.picks;
      if (!picks) try { picks = JSON.parse(localStorage.getItem(saved(round, wallet)) ?? "null") ?? undefined; } catch {}
      setEntry({ ...j.entry, picks });
    }).catch(() => {});
  }, [wallet, round]);

  const done = Object.keys(picks).length === tokens.length;
  const closed = left <= 0;

  async function submit() {
    if (!wallet || !signMessage) return;
    setState("signing");
    setError(null);
    try {
      const from = nextHour(nowS() + 60);
      let sig: Uint8Array;
      try {
        sig = await signMessage(new TextEncoder().encode(pickMessage(round, wallet, mints, picks, from)));
      } catch (e) {
        throw new Error(walletError(e));
      }
      const j = await getJson<{ entry: MyEntry }>("/api/play", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ round, wallet, picks, signature: bs58.encode(sig), start: from }),
      });
      try { localStorage.setItem(saved(round, wallet), JSON.stringify(j.entry.picks)); } catch {}
      setEntry(j.entry);
      setState("idle");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");
      setState("error");
    }
  }

  const mm = Math.max(0, Math.floor(left / 60));
  const shown = entry ? entry.picks ?? {} : picks;
  const from = entry?.start ?? start;

  return (
    <div className="play">
      <div className="play-head">
        <div>
          <span className="muted small">Round · {round.slice(0, 10)}</span>
          <b>{round.slice(11)}:00 UTC</b>
        </div>
        <div className={`play-timer${closed ? " closed" : ""}`}>{closed ? "Closed" : `${Math.floor(mm / 60) ? `${Math.floor(mm / 60)}h ` : ""}${mm % 60}m left`}</div>
      </div>

      <ul className="play-list">
        {tokens.map((t) => {
          const mine = shown[t.mint];
          const bot = botPick(t);
          return (
            <li key={t.mint}>
              <div className="play-token">
                <Link href={`/c/${round}/${t.mint}`}><b>${t.symbol.replace(/^\$/, "")}</b></Link>
                {t.source === "trending" && <span className="src-tag" title="Established token (CoinGecko trending or top-volume pool)">established</span>}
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
                  SolBuddy: <b>{bot === "C" ? "Crash" : "Survive"}</b> <span className="muted small">(score {t.score}{t.launch != null ? ` · launch ${t.launch}` : ""})</span>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {entry ? (
        <div className="play-done">
          <p>
            <b>Locked in.</b> Graded on the 24 hours from {hourLabel(from).slice(11, 16)} UTC, you and SolBuddy alike. Picks stay hidden until
            the round closes, then all of them go on Solana in one memo.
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
          <p className="small muted">
            Sign now and you are graded on the 24 hours from {hourLabel(start).slice(11, 16)} UTC (the next full hour), so price moves you can already see
            don&apos;t count. SolBuddy&apos;s pick is graded on the same hours.
          </p>
          {!signMessage && <p className="small muted">This wallet can&apos;t sign messages.</p>}
          {error && <p className="error small">{error}</p>}
        </div>
      )}
    </div>
  );
}
