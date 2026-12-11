import { lastRun } from "@/lib/tick";
import type { Metadata } from "next";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import Icon from "@/components/Icon";
import VerifyBatch from "@/components/VerifyBatch";
import { getPublicRecord } from "@/lib/calls";
import { BUCKETS, CRASH_RATIO, LAUNCH_BUCKETS, MIN_CALIBRATION_SAMPLES, OUTCOME_HOURS, type Tally } from "@/lib/calls-core";
import { LAUNCH_SURVIVE_MIN } from "@/lib/scoring";

export const dynamic = "force-dynamic"; // one Redis read per view; always shows the latest receipts

export const metadata: Metadata = {
  title: "SolBuddy track record: every call, with receipts on Solana",
  description: "Every hour SolBuddy scores brand-new Solana tokens, commits the calls on Solana, and grades them 24 hours later. Data provided by CoinGecko.",
};

const pct = (x: number | null | undefined) => (x == null ? "n/a" : `${(x * 100).toFixed(0)}%`);
const fmt = (t: number) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
/** Compact "12-12 02:15" for table cells (the column header says UTC). */
const fmtCell = (t: number) => {
  const iso = new Date(t * 1000).toISOString();
  return <><span className="hide-sm">{iso.slice(5, 10)} </span>{iso.slice(11, 16)}</>;
};
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const signed = (x: number | null) => (x == null ? "n/a" : `${x >= 0 ? "+" : ""}${x.toFixed(0)}%`);

function Rate({ t, label }: { t: Tally; label: string }) {
  return (
    <div>
      <span>{label}</span>
      <b>{t.graded ? pct(t.crashRate) : "n/a"}</b>
      <span className="small">{t.graded ? `${t.crashed} of ${t.graded} crashed` : "no graded calls yet"}</span>
    </div>
  );
}

export default async function CallsPage() {
  const [rec, last] = await Promise.all([getPublicRecord(), lastRun().catch(() => 0)]);
  const b = rec?.board;
  const now = Math.floor(Date.now() / 1000);
  const ago = last ? Math.max(0, Math.round((now - last) / 60)) : null;
  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="ok" size={16} /> Proof-of-Call</span>
        <h1>Our track record. With receipts.</h1>
        <p>
          Every hour SolBuddy scores the newest Solana tokens on CoinGecko, then writes a fingerprint of those calls on Solana
          before anyone knows how they end. {OUTCOME_HOURS} hours later we check the price. Only committed batches count, and
          you can check every one against Solana yourself.
        </p>
        <p><Link href="/report" className="button secondary">Daily rug report</Link></p>
        {ago != null && (
          <p className={`live-pill run-status${ago > 90 ? " stale" : ""}`} role="status">
            <span className="dot" aria-hidden="true" />
            {ago > 90 ? `Last hourly run ${Math.round(ago / 60)}h ago` : `Last hourly run ${ago < 1 ? "just now" : `${ago} min ago`}`} · next a few minutes past the hour
          </p>
        )}
      </section>

      {!b || !b.calls ? (
        <section className="card"><p>The first calls are being made. Check back in an hour; grades appear {OUTCOME_HOURS} hours after each call.</p></section>
      ) : (
        <>
          <section className="card">
            <h2>So far</h2>
            <div className="stats big">
              <div><span>Tokens called</span><b>{b.calls.toLocaleString()}</b></div>
              <div><span>Graded after {OUTCOME_HOURS}h</span><b>{b.overall.graded.toLocaleString()}</b></div>
              <div><span>Crashed −{Math.round((1 - CRASH_RATIO) * 100)}% or worse</span><b>{pct(b.overall.crashRate)}</b></div>
              <div><span>Waiting for {OUTCOME_HOURS}h</span><b>{b.pending.toLocaleString()}</b></div>
            </div>
            <h3>Did the score mean anything?</h3>
            <p className="muted small">Share of graded tokens that lost 70%+ within {OUTCOME_HOURS} hours, by the call we made when they were new.</p>
            <div className="stats">
              <Rate t={b.byVerdict["high-risk"]} label="Called high-risk" />
              <Rate t={b.byVerdict["be-careful"]} label="Called be careful" />
              <Rate t={b.byVerdict["looks-ok"]} label="Called looks OK" />
            </div>
            <div className="stats">
              {BUCKETS.map((k) => <Rate key={k.id} t={b.byBucket[k.id]} label={`Score ${k.id}`} />)}
            </div>
            <p className="muted small">
              Window: {b.firstAt ? fmt(b.firstAt) : "n/a"} to {b.lastAt ? fmt(b.lastAt) : "n/a"}. Tokens nobody traded after the call are
              not counted as crashed or survived. Brand-new tokens are under 3 days old, so our rules never call them &quot;looks OK&quot;;
              the &quot;looks OK&quot; calls come from the established sample (trending and top-volume tokens).
            </p>
          </section>

          <section className="card" id="launch">
            <h2>Brand-new tokens: launch score</h2>
            <p className="muted small">
              Almost every token under 3 days old gets a low safety score, so the safety score can&apos;t tell launches apart. Since
              11 Dec 2026 each brand-new token also gets a launch score (0–100) that leaves age out and compares what differs between
              launches: whether the creator can still print or freeze tokens, how spread the holders are, how much the creator holds,
              whether it left the launchpad, liquidity, buyers and trading. It is committed on Solana with the call and graded the same
              way. In Beat the Bot the bot says &quot;survive&quot; on a new token only at launch score {LAUNCH_SURVIVE_MIN}+.
            </p>
            <div className="stats">
              {LAUNCH_BUCKETS.map((k) => (
                <Rate key={k.id} t={b.byLaunch?.[k.id] ?? { graded: 0, crashed: 0, survived: 0, noTrades: 0, crashRate: null }} label={`Launch ${k.id}`} />
              ))}
            </div>
          </section>

          <section className="card" id="model">
            <h2>From score to probability</h2>
            <p className="muted small">
              SolBuddy learns how often tokens with each score really crashed, from the graded calls above, and turns the 0–100 score into a
              crash probability (smoothed, and never higher for a better score). Every version of this model is hashed and written on Solana,
              like the calls.
            </p>
            {!rec.calibration ? (
              <p>Collecting data: the model starts at {MIN_CALIBRATION_SAMPLES} graded calls ({b.overall.graded.toLocaleString()} so far).</p>
            ) : (
              <>
                <div className="cal-chart" role="img" aria-label="Crash probability by score range">
                  {rec.calibration.bins.map((x) => (
                    <div key={x.min} className="cal-col">
                      <div className="cal-bar-wrap">
                        <div className="cal-bar" style={{ height: `${Math.max(2, x.p * 100)}%` }} title={`Model: ${pct(x.p)}`} />
                        {x.n > 0 && <div className="cal-obs" style={{ bottom: `${(x.crashed / x.n) * 100}%` }} title={`Observed: ${x.crashed}/${x.n}`} />}
                      </div>
                      <b>{pct(x.p)}</b>
                      <span>{x.min}–{x.max}</span>
                      <span className="small cal-n">n={x.n}</span>
                    </div>
                  ))}
                </div>
                <p className="small muted">Bars: model crash probability within {OUTCOME_HOURS}h, by score. Dots: what actually happened in that range.</p>
                {rec.calibration.holdout ? (
                  <p>
                    Tested on calls it never saw: trained on the oldest {rec.calibration.holdout.train.toLocaleString()} graded calls, it predicted the newest{" "}
                    {rec.calibration.holdout.test.toLocaleString()} with a Brier score of <b>{rec.calibration.holdout.brier.toFixed(3)}</b>, against{" "}
                    {rec.calibration.holdout.brierBase.toFixed(3)} for always guessing the average.{" "}
                    {rec.calibration.holdout.skill > 0
                      ? <>That is <b>{(rec.calibration.holdout.skill * 100).toFixed(0)}% better</b> than guessing.</>
                      : <>So far it is <b>not</b> better than guessing; we show this anyway.</>}
                  </p>
                ) : (
                  <p className="muted small">The out-of-sample test needs a few more graded calls.</p>
                )}
                {rec.model ? (
                  <p className="small">
                    Committed model <code>{rec.model.hash.slice(0, 16)}…</code> ({rec.model.graded.toLocaleString()} graded calls, {fmt(rec.model.at)}):{" "}
                    {rec.model.receipt ? <a href={`https://solscan.io/tx/${rec.model.receipt.signature}${rec.model.receipt.cluster === "devnet" ? "?cluster=devnet" : ""}`} target="_blank" rel="noreferrer">memo on Solana ↗</a> : "not on-chain"}
                    {" · "}<a href={`/api/calls?model=${rec.model.hash}`}>exact text that was hashed</a>
                  </p>
                ) : (
                  <p className="small muted">The first model version is committed on Solana at the next hourly run.</p>
                )}
              </>
            )}
          </section>

          {rec.calledIt.length > 0 && (
            <section className="card">
              <h2>Called it</h2>
              <p className="muted small">Tokens we called high-risk at launch that then crashed. Each one is in a batch committed on Solana before the crash.</p>
              <div className="table-wrap"><table className="holdings">
                <thead><tr><th>Token</th><th>Called (UTC)</th><th>Score</th><th>{OUTCOME_HOURS}h later</th><th className="hide-sm">Why</th></tr></thead>
                <tbody>
                  {rec.calledIt.map((c) => (
                    <tr key={c.batch + c.mint}>
                      <td><Link href={`/c/${c.batch}/${c.mint}`}>{c.symbol}</Link>{c.source === "trending" && <span className="src-tag" title="Established token (CoinGecko trending or top-volume pool)">established</span>}</td>
                      <td className="nowrap">{fmtCell(c.at)}</td>
                      <td>{c.score}</td>
                      <td className="down">{signed(c.outcome.changePct)}</td>
                      <td className="small hide-sm">{c.reasons.slice(0, 3).join(", ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </section>
          )}

          {rec.latestBatch?.length > 0 && (
            <section className="card">
              <h2>Latest calls, waiting for {OUTCOME_HOURS}h</h2>
              <div className="table-wrap"><table className="holdings">
                <thead><tr><th>Token</th><th>Call</th><th className="hide-sm">Score</th><th className="hide-sm">Liquidity</th><th>Graded at (UTC)</th></tr></thead>
                <tbody>
                  {rec.latestBatch.map((c) => (
                    <tr key={c.batch + c.mint}>
                      <td><Link href={`/c/${c.batch}/${c.mint}`}>{c.symbol}</Link>{c.source === "trending" && <span className="src-tag" title="Established token (CoinGecko trending or top-volume pool)">established</span>}</td>
                      <td><span className={`pill verdict-${c.verdict}`}>{c.verdict.replace("-", " ")}<span className="show-sm"> · {c.score}</span></span></td>
                      <td className="hide-sm">{c.score}{c.launch != null && <span className="launch-tag" title="Launch score: how this launch compares with other brand-new tokens">launch {c.launch}</span>}</td>
                      <td className="hide-sm">{c.liquidityUsd != null ? `$${Math.round(c.liquidityUsd).toLocaleString()}` : "n/a"}</td>
                      <td className="nowrap">{fmtCell(c.at + OUTCOME_HOURS * 3600)}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </section>
          )}

          <section className="card">
            <h2>Latest graded calls</h2>
            <div className="table-wrap"><table className="holdings">
              <thead><tr><th>Token</th><th>Call</th><th className="hide-sm">Score</th><th>{OUTCOME_HOURS}h</th><th>Result</th></tr></thead>
              <tbody>
                {rec.recent.map((c) => (
                  <tr key={c.batch + c.mint}>
                    <td><Link href={`/c/${c.batch}/${c.mint}`}>{c.symbol}</Link>{c.source === "trending" && <span className="src-tag" title="Established token (CoinGecko trending or top-volume pool)">established</span>}</td>
                    <td><span className={`pill verdict-${c.verdict}`}>{c.verdict.replace("-", " ")}<span className="show-sm"> · {c.score}</span></span></td>
                    <td className="hide-sm">{c.score}</td>
                    <td className={(c.outcome.changePct ?? 0) < 0 ? "down" : "up"}>{signed(c.outcome.changePct)}</td>
                    <td>{c.outcome.result === "crashed" ? "Crashed" : c.outcome.result === "survived" ? "Survived" : c.outcome.result === "no-data" ? "No data" : "No trades"}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </section>

          <section className="card">
            <h2>Receipts on Solana</h2>
            <p className="muted small">
              Each batch is hashed (sha256) and the hash is written in a Solana memo. &quot;Verify hash&quot; downloads the batch and recomputes
              the hash in your browser; compare it with the memo on Solscan.
              {rec.receiptWallet && (
                <> Every receipt is signed by <a href={`https://solscan.io/account/${rec.receiptWallet.address}${rec.receiptWallet.cluster === "devnet" ? "?cluster=devnet" : ""}`} target="_blank" rel="noreferrer"><code>{short(rec.receiptWallet.address)}</code></a> on Solana {rec.receiptWallet.cluster}.</>
              )}
            </p>
            <div className="table-wrap"><table className="holdings">
              <thead><tr><th>Batch (UTC)</th><th className="hide-sm">Calls</th><th className="hide-sm">sha256</th><th>Receipt</th><th /></tr></thead>
              <tbody>
                {rec.batches.slice(0, 48).map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap"><a href={`/api/calls?batch=${x.id}`} title={`${x.id}:00 UTC`}>{x.id.slice(5).replace("T", " ")}:00</a></td>
                    <td className="hide-sm">{x.calls}</td>
                    <td className="hide-sm"><code>{short(x.hash)}</code></td>
                    <td className="nowrap">{x.receipt ? <a href={`https://solscan.io/tx/${x.receipt.signature}${x.receipt.cluster === "devnet" ? "?cluster=devnet" : ""}`} target="_blank" rel="noreferrer"><span className="hide-sm">{short(x.receipt.signature)}{x.receipt.cluster === "devnet" ? " (devnet)" : ""}</span><span className="show-sm">memo</span> <Icon name="external" size={12} /></a> : "not committed"}</td>
                    <td><VerifyBatch id={x.id} receipt={x.receipt} /></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </section>
        </>
      )}
      <section className="card">
        <h2>How it works</h2>
        <ol className="small">
          <li>Every hour: up to 40 tokens. Up to 15 established tokens from CoinGecko&apos;s <code>trending_pools</code> and top Solana <code>pools</code> by 24h volume (DEX pools at least 3 days old with $50K+ liquidity, no stablecoins, wrapped tokens or large caps), so the record covers the whole score range; an established token can be called again once its last call is a day old; then brand-new tokens from <code>new_pools</code> (up to 200 pools): tradable DEX pools with $5K+ liquidity first, launchpad (bonding-curve) tokens fill the rest. Trending tokens from about 19:00 UTC on 10 Dec 2026, top-volume pools and daily re-calls from 11 Dec 2026; before that only new pools. Each new token is called once and scored with the same rules as the token check, using CoinGecko token info (mint/freeze authority, honeypot, holders, developer share). A token whose info CoinGecko can&apos;t return is skipped, not scored.</li>
          <li>The batch is stored and its sha256 is written on Solana in a memo, signed by SolBuddy&apos;s receipt wallet. If the memo fails it is retried for up to 2 hours; a batch that never makes it on-chain stays listed as &quot;not committed&quot; and is left out of every number on this page.</li>
          <li>{OUTCOME_HOURS} hours later: the price at exactly call time + {OUTCOME_HOURS}h is read from the pool&apos;s hourly CoinGecko candles for that window, so a late grading run gives the same answer. A drop of 70% or more counts as crashed. If CoinGecko can&apos;t return candles after 6 tries, the call is marked &quot;no data&quot; and left out.</li>
          <li>&quot;Verify on Solana&quot; rebuilds the batch text in your browser, hashes it, and compares it with the memo read straight from a Solana RPC node. Format (v3): <code>solbuddy-calls-v3</code>, the batch id, then one line per call <code>mint|pool|at|priceUsd|score|verdict|source|liquidityUsd</code>, sorted by mint in byte order, joined with newlines. Older batches use v2 (first six fields) or v1.</li>
        </ol>
        <Attribution />
      </section>
    </>
  );
}
