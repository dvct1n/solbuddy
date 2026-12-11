"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import Attribution from "@/components/Attribution";
import Icon from "@/components/Icon";
import { getJson } from "@/components/friendly";
import {
  MAX_BILL_VND,
  MAX_PEOPLE,
  MIN_BILL_VND,
  MIN_PEOPLE,
  karmaLabel,
  pctText,
  splitBill,
  vnd,
  vndToUsdc,
} from "@/lib/split-core";

type Row = { name: string; wallet: string };
type Preview = { key: string; vndPerUsdc: number; rateAt: string; results: { pct: number | null; ok: boolean; reason?: "read" | "coverage" | null }[] };

/** Big public wallets anyone can look up, so the split can be tried without asking friends for addresses. */
const DEMO: Row[] = [
  { name: "An", wallet: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM" },
  { name: "Binh", wallet: "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY" },
  { name: "Chi", wallet: "GThUX1Atko4tqhN2NaiTazWSeFWMuiUvfFnyJyUghFMJ" },
];

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export default function SplitPage() {
  const router = useRouter();
  const { publicKey } = useWallet();
  const [title, setTitle] = useState("Hotpot night");
  const [bill, setBill] = useState("850000");
  const [rows, setRows] = useState<Row[]>([
    { name: "", wallet: "" },
    { name: "", wallet: "" },
    { name: "", wallet: "" },
  ]);
  const [payer, setPayer] = useState(0);
  const [karma, setKarma] = useState(50);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<"preview" | "create" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const wallets = rows.map((r) => r.wallet.trim());
  const key = wallets.join(",");
  // A preview belongs to one exact list of wallets: edit any address and it is gone.
  const live = preview && preview.key === key ? preview : null;
  const billVnd = Math.round(Number(String(bill).replace(/[^\d]/g, "")));

  useEffect(() => {
    if (publicKey && rows.every((r) => !r.wallet)) setRows((rs) => rs.map((r, i) => (i === 0 ? { name: r.name || "Me", wallet: publicKey.toBase58() } : r)));
  }, [publicKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const shares = useMemo(() => {
    if (!live || !(billVnd > 0)) return null;
    return splitBill(billVnd, live.results.map((r) => r.pct), karma);
  }, [live, billVnd, karma]);

  function setRow(i: number, patch: Partial<Row>) {
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function check(): string | null {
    if (!(billVnd >= MIN_BILL_VND && billVnd <= MAX_BILL_VND)) return `Enter a bill between ${vnd(MIN_BILL_VND)} and ${vnd(MAX_BILL_VND)}.`;
    const bad = wallets.findIndex((w) => !BASE58.test(w));
    if (bad >= 0) return `${rows[bad].name || `Person ${bad + 1}`}: paste a Solana wallet address (32 to 44 letters and numbers).`;
    if (new Set(wallets).size !== wallets.length) return "Each person needs a different wallet.";
    return null;
  }

  async function runPreview(e?: React.FormEvent) {
    e?.preventDefault();
    const problem = check();
    setErr(problem);
    if (problem) return;
    setBusy("preview");
    try {
      const j = await getJson<Omit<Preview, "key">>("/api/split/week", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallets }),
      });
      setPreview({ ...j, key });
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    const problem = check();
    setErr(problem);
    if (problem || !live) return;
    setBusy("create");
    try {
      const j = await getJson<{ id: string }>("/api/split", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, billVnd, karma, payer, people: rows.map((r, i) => ({ name: r.name || `Friend ${i + 1}`, wallet: r.wallet.trim() })) }),
      });
      router.push(`/split/${j.id}`);
    } catch (e: any) {
      setErr(e.message);
      setBusy(null);
    }
  }

  const anyFailed = live?.results.some((r) => !r.ok);

  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="receipt" size={16} /> KarmaSplit</span>
        <h1>Split the bill. Winners pay a bit more.</h1>
        <p>
          Add your friends' Solana wallets and the bill in VND. SolBuddy looks at how each wallet did this week. Slide the karma bar to let
          whoever made the most chip in more. Everyone gets a Solana Pay link to send their share in USDC.
        </p>
      </section>

      <form className="card form split-form" onSubmit={runPreview}>
        <div className="split-top">
          <label>What's it for?<input value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} /></label>
          <label>
            Bill total (VND)
            <input inputMode="numeric" value={bill} onChange={(e) => setBill(e.target.value.replace(/[^\d]/g, ""))} aria-describedby="bill-hint" />
            <span id="bill-hint" className="muted small">{billVnd > 0 ? vnd(billVnd) : " "}</span>
          </label>
        </div>

        <fieldset className="split-people">
          <legend>Who was there? <span className="muted small">Tick who paid the bill. They receive the USDC.</span></legend>
          {rows.map((r, i) => (
            <div className="split-row" key={i}>
              <label className="split-payer" title="Paid the bill">
                <input type="radio" name="payer" checked={payer === i} onChange={() => setPayer(i)} aria-label={`${r.name || `Person ${i + 1}`} paid the bill`} />
                <span>Paid</span>
              </label>
              <input className="split-name" placeholder={`Name ${i + 1}`} maxLength={24} value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} aria-label={`Name of person ${i + 1}`} />
              <input className="split-wallet" placeholder="Solana wallet address" value={r.wallet} spellCheck={false} autoComplete="off" onChange={(e) => setRow(i, { wallet: e.target.value.trim() })} aria-label={`Wallet of person ${i + 1}`} />
              {rows.length > MIN_PEOPLE && (
                <button type="button" className="secondary split-x" aria-label={`Remove person ${i + 1}`} onClick={() => { setRows(rows.filter((_, j) => j !== i)); setPayer((p) => (p === i ? 0 : p > i ? p - 1 : p)); }}>
                  ×
                </button>
              )}
            </div>
          ))}
          <div className="examples">
            {rows.length < MAX_PEOPLE && <button type="button" className="chip" onClick={() => setRows([...rows, { name: "", wallet: "" }])}>+ Add person</button>}
            {publicKey && !wallets.includes(publicKey.toBase58()) && (
              <button type="button" className="chip" onClick={() => { const i = rows.findIndex((r) => !r.wallet); if (i >= 0) setRow(i, { name: rows[i].name || "Me", wallet: publicKey.toBase58() }); else if (rows.length < MAX_PEOPLE) setRows([...rows, { name: "Me", wallet: publicKey.toBase58() }]); }}>
                Use my wallet
              </button>
            )}
            <button type="button" className="chip" onClick={() => { setRows(DEMO); setPayer(0); setErr(null); }}>Try with demo wallets</button>
          </div>
        </fieldset>

        <button type="submit" disabled={busy !== null}>{busy === "preview" ? "Reading wallets…" : live ? "Refresh this week's numbers" : "Preview the split"}</button>
        {err && <p className="error" role="alert">{err}</p>}
      </form>

      {live && shares && (
        <section className="card">
          <h2 className="section-title">How it splits</h2>
          <label className="karma">
            <span>
              Karma: <b>{karmaLabel(karma)}</b> <span className="muted small">({karma}%)</span>
            </span>
            <input type="range" min={0} max={100} step={5} value={karma} onChange={(e) => setKarma(Number(e.target.value))} aria-valuetext={`${karmaLabel(karma)}, ${karma}%`} />
            <span className="muted small karma-ends"><span>Even split</span><span>Winners pay more</span></span>
          </label>
          <div className="table-wrap">
            <table className="holdings split-table">
              <thead>
                <tr><th>Who</th><th>This week</th><th className="col-pays">Pays</th><th className="num">VND</th><th className="num">USDC</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const pct = live.results[i]?.pct ?? null;
                  return (
                    <tr key={i}>
                      <td><b>{r.name || `Friend ${i + 1}`}</b>{i === payer && <span className="chip-mini split-paid-tag">paid the bill</span>}<div className="split-pays-sm muted small">pays {shares.sharePct[i].toFixed(1)}%</div></td>
                      <td className={pct == null ? "muted" : pct >= 0 ? "up" : "down"}>{live.results[i]?.ok === false ? (live.results[i]?.reason === "coverage" ? "too new to measure" : "couldn't read") : pctText(pct)}</td>
                      <td className="col-pays">{shares.sharePct[i].toFixed(1)}%</td>
                      <td className="num">{vnd(shares.shareVnd[i])}</td>
                      <td className="num">{i === payer ? "—" : `$${vndToUsdc(shares.shareVnd[i], live.vndPerUsdc).toFixed(2)}`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            "This week" is how each wallet's current tokens changed in value over the last 7 days (from CoinGecko prices).
            At full karma, every 1% a wallet gained adds 3% to its share weight; nobody pays less than a fifth of an even share.
            1 USDC = {vnd(live.vndPerUsdc)}.
          </p>
          {anyFailed && karma > 0 && (
            <p className="error">
              {live.results.some((r) => r.reason === "coverage")
                ? "Most of one wallet is in tokens with no price from 7 days ago, so its week can't be measured. Set karma to 0 for an even split."
                : "We couldn't read all of one wallet. Refresh, or set karma to 0 for an even split."}
            </p>
          )}
          <button onClick={create} disabled={busy !== null || (anyFailed && karma > 0)}>
            {busy === "create" ? "Making the links…" : "Create payment links"}
          </button>
          <p className="muted small">
            <Icon name="shield" size={14} /> Solana wallets are public by design, but SolBuddy only shows each wallet's 7-day % change, never balances. Only add
            friends who said yes.
          </p>
          <Attribution at={live.rateAt} />
        </section>
      )}
    </>
  );
}
