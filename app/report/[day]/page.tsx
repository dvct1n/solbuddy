import type { Metadata } from "next";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import ShareRow from "@/components/ShareRow";
import { getDailyReport } from "@/lib/calls";
import { CRASH_RATIO, OUTCOME_HOURS, isDay, type DailyReport, type Tally } from "@/lib/calls-core";
import { APP_URL } from "@/lib/constants";
import { headline, statusLine } from "./headline";

export const revalidate = 300;

type Props = { params: Promise<{ day: string }> };

const pct = (x: number | null) => (x == null ? "n/a" : `${(x * 100).toFixed(0)}%`);
const signed = (x: number | null) => (x == null ? "n/a" : `${x >= 0 ? "+" : ""}${x.toFixed(0)}%`);
const fmt = (t: number) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { day } = await params;
  if (!isDay(day)) return { title: "SolBuddy rug report" };
  const r = await getDailyReport(day).catch(() => null);
  if (!r) return { title: "SolBuddy rug report" };
  const { title, line } = headline(r);
  return {
    title,
    description: `${line} Every call committed on Solana before the outcome. Data provided by CoinGecko.`,
    openGraph: { title },
    twitter: { card: "summary_large_image", title },
  };
}

function Rate({ t, made, label, cls }: { t: Tally; made: number; label: string; cls: string }) {
  return (
    <div className={`verdict-${cls}`}>
      <span>{label}</span>
      <b>{t.graded ? pct(t.crashRate) : "n/a"}</b>
      <span className="small">{t.graded ? `${t.crashed} of ${t.graded} graded crashed` : "none graded"} · {made} called</span>
    </div>
  );
}

function CrashTable({ rows }: { rows: DailyReport["calledIt"] }) {
  return (
    <div className="table-wrap"><table className="holdings">
      <thead><tr><th>Token</th><th>Call</th><th>{OUTCOME_HOURS}h later</th><th className="hide-sm">Worst</th><th className="hide-sm">Why</th></tr></thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.batch + c.mint}>
            <td><Link href={`/c/${c.batch}/${c.mint}`}>{c.symbol}</Link>{c.source === "trending" && <span className="src-tag" title="Established token">established</span>}</td>
            <td><span className={`pill verdict-${c.verdict}`}>{c.verdict.replace("-", " ")} · {c.score}</span></td>
            <td className="down">{signed(c.outcome.changePct)}</td>
            <td className="hide-sm down">{signed(c.outcome.worstPct)}</td>
            <td className="small hide-sm">{c.reasons.slice(0, 3).join(", ")}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  );
}

export default async function ReportPage({ params }: Props) {
  const { day } = await params;
  if (!isDay(day)) return <p className="error">Not a date. Use /report/YYYY-MM-DD.</p>;
  const r = await getDailyReport(day);
  const { title, line } = headline(r);
  const url = `${APP_URL}/report/${day}`;
  const now = Math.floor(Date.now() / 1000);
  const today = new Date(now * 1000).toISOString().slice(0, 10);
  const prev = shift(day, -1);
  const next = shift(day, 1);
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Daily rug report · {day} (UTC)</span>
        <h1>{r.calls ? title : `No calls on ${day}`}</h1>
        <p>{r.calls ? line : "SolBuddy made no committed calls that day."}</p>
        <p className="row" style={{ marginTop: 16 }}>
          {isDay(prev) && <Link className="button secondary" href={`/report/${prev}`}>← {prev}</Link>}
          {next <= today && <Link className="button secondary" href={`/report/${next}`}>{next} →</Link>}
        </p>
      </section>

      {r.calls > 0 && (
        <section className="card">
          <h2>Crash rate by call</h2>
          <p className="muted small">
            A call is graded {OUTCOME_HOURS}h after it was made. Crashed = price {OUTCOME_HOURS}h later at or below {CRASH_RATIO * 100}% of the call price.
            {" "}{statusLine(r)}.
            {r.pending > 0 && (now < r.finalAt
              ? ` The last batch of the day is due for grading at ${fmt(r.finalAt)}.`
              : " The pending ones are waiting for CoinGecko candles and are retried every hour.")}
            {r.noTrades + r.noData > 0 && " Calls with no trades or no data have no result and are left out of every rate."}
          </p>
          <div className="stats big">
            <Rate t={r.byVerdict["high-risk"]} made={r.made["high-risk"]} label="High risk" cls="high-risk" />
            <Rate t={r.byVerdict["be-careful"]} made={r.made["be-careful"]} label="Be careful" cls="be-careful" />
            <Rate t={r.byVerdict["looks-ok"]} made={r.made["looks-ok"]} label="Looks OK" cls="looks-ok" />
            <div><span>Calls that day</span><b>{r.calls}</b><span className="small">{statusLine(r).replace(/^[^:]*: /, "")}</span></div>
          </div>
          <ShareRow url={url} text={`${title}. ${line}`} />
        </section>
      )}

      {r.calledIt.length > 0 && (
        <section className="card">
          <h2>Called it</h2>
          <p className="muted small">Flagged high-risk at call time, then crashed. Each call sits in a batch hashed on Solana before the crash.</p>
          <CrashTable rows={r.calledIt} />
        </section>
      )}

      {r.missed.length > 0 && (
        <section className="card">
          <h2>Missed</h2>
          <p className="muted small">Crashed even though SolBuddy did not call them high-risk. Shown so the record stays honest.</p>
          <CrashTable rows={r.missed} />
        </section>
      )}

      <p><Link href="/calls" className="button secondary">Full track record</Link> <Link href="/" className="button secondary">Check a token</Link></p>
      <Attribution />
    </>
  );
}
