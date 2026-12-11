"use client";
import type { SafetyReport } from "@/lib/safety";
import Attribution from "./Attribution";
import Icon from "./Icon";

const VERDICT_LABEL = { "looks-ok": "Looks OK", "be-careful": "Be careful", "high-risk": "High risk" } as const;
const STATUS_LABEL = { ok: "Passed", warn: "Warning", bad: "Failed", unknown: "No data" } as const;

function fmtUsd(n: number | null) {
  if (n == null) return "n/a";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(3)}`;
}

export default function SafetyCard({ r }: { r: SafetyReport }) {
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

      <ul className="checks">
        {r.checks.map((c) => (
          <li key={c.id} className={`check ${c.status}`}>
            <span className="icon"><Icon name={c.status} size={20} label={STATUS_LABEL[c.status]} /></span>
            <div>
              <b>{c.title}</b> {c.value && <span className="muted">· {c.value}</span>}
              <p>{c.explain}</p>
            </div>
          </li>
        ))}
      </ul>
      <Attribution at={r.fetchedAt} />
    </section>
  );
}
