"use client";
import { useEffect, useState } from "react";
import Attribution from "@/components/Attribution";
import TxStatus from "@/components/TxStatus";
import { useActionTx } from "@/components/useActionTx";
import Icon from "@/components/Icon";
import { MAX_WEEKLY_USD, MIN_WEEKLY_USD, blinkUrl } from "@/lib/constants";
import type { SafetyReport } from "@/lib/safety";

type Goal = { name: string; mint: string; symbol: string; weeklyUsd: number; targetUsd: number; createdAt: string };
const KEY = "solbuddy:piggy";
const BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME;

export default function Piggy() {
  const [goal, setGoal] = useState<Goal | null>(null);
  const [form, setForm] = useState({ name: "Trip to Da Nang", token: "SOL", weeklyUsd: "10", targetUsd: "300" });
  const [check, setCheck] = useState<SafetyReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tx = useActionTx();

  useEffect(() => {
    const g = localStorage.getItem(KEY);
    if (!g) return;
    const saved = JSON.parse(g) as Goal;
    // Goals saved before the limit existed are clamped, so the Blink never asks for an amount the Action refuses.
    saved.weeklyUsd = Math.max(MIN_WEEKLY_USD, Math.min(MAX_WEEKLY_USD, Number(saved.weeklyUsd) || MIN_WEEKLY_USD));
    setGoal(saved);
  }, []);

  useEffect(() => {
    if (!goal) return;
    fetch(`/api/safety?token=${goal.mint}`).then((r) => r.json()).then((j) => !j.error && setCheck(j));
  }, [goal]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const weekly = Number(form.weeklyUsd);
      if (!(weekly >= MIN_WEEKLY_USD && weekly <= MAX_WEEKLY_USD)) throw new Error(`The weekly amount must be between $${MIN_WEEKLY_USD} and $${MAX_WEEKLY_USD}.`);
      if (!(Number(form.targetUsd) > 0)) throw new Error("Set a goal amount above $0.");
      const res = await fetch(`/api/safety?token=${encodeURIComponent(form.token)}`);
      const r = await res.json();
      if (!res.ok) throw new Error(r.error);
      if (r.verdict === "high-risk") throw new Error(`${r.symbol} failed the safety check (score ${r.score}/100). Pick a safer token for your savings.`);
      const g: Goal = {
        name: form.name, mint: r.address, symbol: r.symbol,
        weeklyUsd: Number(form.weeklyUsd), targetUsd: Number(form.targetUsd), createdAt: new Date().toISOString(),
      };
      localStorage.setItem(KEY, JSON.stringify(g));
      setGoal(g);
      setCheck(r);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!goal) {
    return (
      <>
        <section className="hero">
          <span className="eyebrow"><Icon name="piggy" size={16} /> Piggy bank</span>
          <h1>Save a little every week.</h1>
          <p>Pick a goal and a token that passes the safety check. Each week, save a fixed dollar amount in one tap. Buying the same amount regularly (DCA) means you don't have to guess the best moment.</p>
        </section>
        <form className="card form" onSubmit={create}>
          <label>Goal name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Token to save in<input value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} placeholder="SOL, JUP or a mint address" /></label>
          <label>Each week (USDC)<input type="number" min={MIN_WEEKLY_USD} max={MAX_WEEKLY_USD} value={form.weeklyUsd} onChange={(e) => setForm({ ...form, weeklyUsd: e.target.value })} /></label>
          <label>Goal (USD)<input type="number" min="1" value={form.targetUsd} onChange={(e) => setForm({ ...form, targetUsd: e.target.value })} /></label>
          <button disabled={busy}>{busy ? "Checking token…" : "Create piggy bank"}</button>
          {err && <p className="error" role="alert">{err}</p>}
        </form>
      </>
    );
  }

  const weeks = Math.ceil(goal.targetUsd / goal.weeklyUsd);
  const actionPath = `/api/actions/dca?mint=${goal.mint}&usd=${goal.weeklyUsd}`;
  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="piggy" size={16} /> Piggy bank</span>
        <h1>{goal.name}</h1>
        <p>Saving ${goal.weeklyUsd} of {goal.symbol} every week toward ${goal.targetUsd} (about {weeks} weeks).</p>
      </section>
      <section className="card">
        {check && (
          <p>
            This week's safety check for {check.symbol}: <b>{check.score}/100</b> ({check.verdict.replace("-", " ")}).{" "}
            {check.verdict === "high-risk" ? "Saving is paused until it looks safer." : "OK to save."}
          </p>
        )}
        <button disabled={tx.status.state === "working" || check?.verdict === "high-risk"} onClick={() => tx.run(actionPath)}>
          {tx.connected ? `Save $${goal.weeklyUsd} in ${goal.symbol} now` : "Connect wallet to save"}
        </button>
        <p className="muted small">Swaps USDC from your wallet into {goal.symbol} via Jupiter. You approve every transaction.</p>
        <TxStatus status={tx.status} />
        <h4>Weekly reminder</h4>
        <p className="muted small">
          Track progress on the <a href="/wallet">My week</a> page.
          {BOT && <> For a Monday reminder with a one-tap Blink, message <a href={`https://t.me/${BOT}`}>@{BOT}</a>: <code>/piggy {goal.symbol} {goal.weeklyUsd} {goal.targetUsd} {goal.name}</code></>}
        </p>
        <p className="muted small">Blink for this week's slice: <a href={blinkUrl(actionPath)} target="_blank" rel="noreferrer">open</a></p>
        <button className="secondary" style={{ marginTop: 16 }} onClick={() => { localStorage.removeItem(KEY); setGoal(null); setCheck(null); }}><Icon name="trash" size={18} /> Delete goal</button>
        <Attribution at={check?.fetchedAt} />
      </section>
    </>
  );
}
