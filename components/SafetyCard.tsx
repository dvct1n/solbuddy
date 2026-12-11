"use client";
import type { SafetyReport } from "@/lib/safety";
import Attribution from "./Attribution";
import Icon from "./Icon";

const VERDICT_LABEL = { "looks-ok": "Looks OK", "be-careful": "Be careful", "high-risk": "High risk" } as const;
const STATUS_LABEL = { ok: "Passed", warn: "Warning", bad: "Failed", unknown: "No data" } as const;
/** What a newcomer should do, in one line, for each verdict. */
const ADVICE = {
  "looks-ok": "No red flags today. Prices can still fall, so only buy what you can afford to lose.",
  "be-careful": "If you buy, use a small amount you can afford to lose, and check again before adding more.",
  "high-risk": "Don't buy. If you already hold it, don't add more. SolBuddy won't build a swap for it.",
} as const;
const ORDER = { bad: 0, warn: 1, unknown: 2, ok: 3 } as const;

type CheckItem = SafetyReport["checks"][number];
function CheckRow({ c }: { c: CheckItem }) {
  return (
    <li className={`check ${c.status}`}>
      <span className="icon"><Icon name={c.status} size={20} label={STATUS_LABEL[c.status]} /></span>
      <div>
        <b>{c.title}</b> {c.value && <span className="muted">· {c.value}</span>}
        <p>{c.explain}</p>
      </div>
    </li>
  );
}

function fmtUsd(n: number | null) {
  if (n == null) return "n/a";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

export default function SafetyCard({ r }: { r: SafetyReport }) {
  const sorted = [...r.checks].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const issues = sorted.filter((c) => c.status !== "ok");
  const passed = sorted.filter((c) => c.status === "ok");
  // "Looks OK" can still carry a warning or a check we couldn't run: the advice must not say "no red flags" above it.
  const flagged = issues.some((c) => c.status === "bad" || c.status === "warn");
  const advice =
    r.verdict !== "looks-ok"
      ? ADVICE[r.verdict]
      : flagged
        ? "Mostly fine, but read the warning below first. Only buy what you can afford to lose."
        : issues.length
          ? "No red flags in what we could check. Prices can still fall, so only buy what you can afford to lose."
          : ADVICE["looks-ok"];
  return (
    <section className={`card verdict-${r.verdict}`}>
      <div className="token-head">
        {r.image && <img src={r.image} alt="" width={48} height={48} className="token-img" />}
        <div>
          <h2>
            {r.name} <span className="muted">({r.symbol})</span>
          </h2>
          <code className="muted small">{r.address}</code>
        </div>
        <div className="score" style={{ ["--score" as any]: r.score }} role="img" aria-label={`Safety score ${r.score} out of 100, ${VERDICT_LABEL[r.verdict]}`}>
          <div className="score-num">{r.score}</div>
          <div className="score-label">{VERDICT_LABEL[r.verdict]}</div>
        </div>
      </div>
      <p className="headline">{r.headline}</p>
      <p className={`advice advice-${r.verdict}`}><b>What to do:</b> {advice}</p>
      {r.launch != null && (
        <p className="launch-line" role="note">
          <b>Launch score {r.launch}/100</b>: how this launch compares with other brand-new tokens (issuer powers, holder spread,
          creator share, liquidity, buyers). It is not a safety rating; <a href="/calls#launch">see how it is graded</a>.
        </p>
      )}
      {r.rugOdds && (r.rugOdds.model ? (
        <p className="rug-odds" role="note">
          <b>{Math.round(r.rugOdds.model.p * 100)}% chance</b> this token loses 70% or more within 24 hours, estimated from SolBuddy&apos;s own{" "}
          {r.rugOdds.model.graded.toLocaleString()} graded calls (model <code>{r.rugOdds.model.hash.slice(0, 8)}</code>, committed on Solana).{" "}
          <a href="/calls#model">How sure is this?</a>
        </p>
      ) : (
        <p className="rug-odds" role="note">
          <b>{Math.round(r.rugOdds.crashRate * 10)} out of 10</b> new tokens with a score like this ({r.rugOdds.bucket}) lost 70% or more
          within 24 hours, in SolBuddy&apos;s own {r.rugOdds.graded} graded calls. <a href="/calls">See the receipts</a>
        </p>
      ))}

      <div className="stats">
        <div><span>Price</span><b>{fmtUsd(r.priceUsd)}</b></div>
        <div><span>24h change</span><b>{r.priceChange24hPct == null ? "n/a" : `${r.priceChange24hPct.toFixed(1)}%`}</b></div>
        <div><span>Liquidity</span><b>{fmtUsd(r.liquidityUsd)}</b></div>
        <div><span>24h volume</span><b>{fmtUsd(r.volume24hUsd)}</b></div>
        <div><span>Market cap</span><b>{fmtUsd(r.marketCapUsd ?? r.fdvUsd)}</b></div>
        <div><span>Holders</span><b>{r.holderCount?.toLocaleString() ?? "n/a"}</b></div>
      </div>

      {/* Problems first; the checks that passed fold away so the answer stays short. */}
      {issues.length > 0 && (
        <ul className="checks">
          {issues.map((c) => <CheckRow key={c.id} c={c} />)}
        </ul>
      )}
      {passed.length > 0 && (
        <details className="passed-checks" open={issues.length === 0}>
          <summary>{passed.length} {passed.length === 1 ? "check" : "checks"} passed</summary>
          <ul className="checks">
            {passed.map((c) => <CheckRow key={c.id} c={c} />)}
          </ul>
        </details>
      )}
      <Attribution at={r.fetchedAt} />
    </section>
  );
}
