import { Suspense } from "react";
import NightMountains from "@/components/NightMountains";
import Link from "next/link";
import Checker from "@/components/Checker";
import Icon, { type IconName } from "@/components/Icon";
import ReplayChart from "@/components/ReplayChart";
import { checkToken, type SafetyReport } from "@/lib/safety";
import { replayToken, type ReplayReport } from "@/lib/replay";
import { usd } from "@/lib/scoring";
import { getPublicRecord, type PublicRecord } from "@/lib/calls";

// The landing page shows real, cached CoinGecko data and the live Proof-of-Call record (refreshed every 5 minutes).
export const revalidate = 300;

const DEMO_RUG = "Bo9jh3wsmcC2AjakLWzNmKJ3SgtZmXEcSaW7L2FAvUsU"; // LIBRA, crashed Feb 2025
const DEMO_SAFE = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN"; // JUP

async function safe<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

const fmtUtc = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";

const CHECKS: { title: string; why: string }[] = [
  { title: "Liquidity", why: "Is there enough money in the pools to sell later?" },
  { title: "Pool age", why: "Most rugs happen in the first days." },
  { title: "Top 10 holders", why: "Can a few wallets crash the price?" },
  { title: "Mint authority", why: "Can the creator print more tokens?" },
  { title: "Freeze authority", why: "Can the creator freeze your tokens?" },
  { title: "Honeypot", why: "Can you actually sell after you buy?" },
  { title: "Creator holdings", why: "How much could the dev dump?" },
  { title: "24h volatility", why: "Is the price swinging wildly?" },
  { title: "Trading activity", why: "Is anyone really trading it?" },
  { title: "Launchpad status", why: "Still on a bonding curve?" },
  { title: "GeckoTerminal score", why: "CoinGecko's own trust signal." },
];

function FeatureCard({
  badge,
  icon,
  tag,
  title,
  body,
  href,
  cta,
  children,
}: {
  badge?: "HOT" | "NEW";
  icon: IconName;
  tag: string;
  title: string;
  body: string;
  href: string;
  cta: string;
  children?: React.ReactNode;
}) {
  return (
    <article className="feature glass">
      <div className="feature-head">
        <span className="tag">{tag}</span>
        {badge && <span className={`badge badge-${badge.toLowerCase()}`}>{badge}</span>}
      </div>
      <h3>{title}</h3>
      <p className="muted">{body}</p>
      {children}
      <Link href={href} className="button outline-strong feature-cta">
        <Icon name={icon} size={16} /> {cta} →
      </Link>
    </article>
  );
}

export default async function Home() {
  const [rug, jup, rec] = await Promise.all([
    safe<ReplayReport>(replayToken(DEMO_RUG)),
    safe<SafetyReport>(checkToken(DEMO_SAFE)),
    safe<PublicRecord | null>(getPublicRecord()),
  ]);
  const board = rec?.board;
  const red = board?.byVerdict["high-risk"];
  const lastReceipt = rec?.batches.find((b) => b.receipt);
  const solscan = (sig: string, cluster?: string) => `https://solscan.io/tx/${sig}${cluster === "devnet" ? "?cluster=devnet" : ""}`;
  const latest = rec ? [...rec.recent.slice(0, 3)] : [];

  return (
    <>
      {/* ---------- Hero ---------- */}
      <section className="hero-panel" aria-labelledby="hero-title">
        <NightMountains />
        <div className="hero-center">
        <a className="live-pill" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
          <span className="dot" aria-hidden="true" /> Live on Solana mainnet · Data by CoinGecko
        </a>
        <h1 id="hero-title">
          SolBuddy
          <span className="sub"><span className="dim">check before you </span>buy</span>
        </h1>
        </div>
        <div className="hero-foot">
          <div className="hero-copy">
            <p className="caption">A Solana wallet companion for crypto newcomers</p>
            <p>Plain-language token safety from live CoinGecko data, with a public track record: every hour we call the newest Solana tokens, commit the calls on Solana, and grade ourselves 24 hours later.</p>
          </div>
          <div className="hero-actions">
            <Link href="/play" className="button secondary">Beat the Bot</Link>
            <Link href="/calls" className="button secondary">See our track record</Link>
            <a href="#check" className="button">Check a token</a>
          </div>
        </div>
      </section>

      <section className="statement">
        <h2>
          You paste a token,
          <br />
          SolBuddy reads the chain,
          <br />
          <span className="dim">and tells you in plain words.</span>
        </h2>
        <p className="muted">Mainnet. You sign every transaction. Not financial advice.</p>
      </section>

      {/* ---------- Live "window": Proof-of-Call track record ---------- */}
      {board && board.calls > 0 && (
        <section className="window glass" aria-label="Live Proof-of-Call track record">
          <div className="window-bar">
            <span className="lights" aria-hidden="true"><i /><i /><i /></span>
            <code className="crumb">solbuddy / track-record / live</code>
          </div>
          <div className="window-body">
            <dl className="window-stats">
              <div><dt>Tokens called</dt><dd>{board.calls.toLocaleString()}</dd></div>
              <div><dt>Graded after 24h</dt><dd>{board.overall.graded.toLocaleString()}</dd></div>
              <div><dt>Called red → crashed</dt><dd className="bad">{red && red.graded ? `${Math.round((red.crashRate ?? 0) * 100)}% (${red.crashed}/${red.graded})` : "grading…"}</dd></div>
              <div><dt>Latest receipt</dt><dd className="ok">{lastReceipt?.receipt ? <a href={solscan(lastReceipt.receipt.signature, lastReceipt.receipt.cluster)} target="_blank" rel="noreferrer">{lastReceipt.id.slice(11)}:00 UTC ↗</a> : "n/a"}</dd></div>
            </dl>
            <div className="window-chart">
              <p className="window-title">Every call is committed on Solana before anyone knows how it ends.</p>
              {latest.length ? (
                <ul className="call-list">
                  {latest.map((c) => (
                    <li key={c.batch + c.mint}>
                      <span className={`pill verdict-${c.verdict}`}>{c.verdict.replace("-", " ")} · {c.score}</span>
                      <b><Link href={`/c/${c.batch}/${c.mint}`}>{c.symbol}</Link></b>
                      <span className={(c.outcome.changePct ?? 0) < 0 ? "down" : "up"}>
                        {c.outcome.changePct == null ? "no trades" : `${c.outcome.changePct >= 0 ? "+" : ""}${c.outcome.changePct.toFixed(0)}% in 24h`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <>
                  <p className="muted small">Latest calls, waiting for their 24 hours:</p>
                  <ul className="call-list">
                    {(rec?.latestBatch ?? []).slice(0, 3).map((c) => (
                      <li key={c.batch + c.mint}>
                        <span className={`pill verdict-${c.verdict}`}>{c.verdict.replace("-", " ")} · {c.score}</span>
                        <b><Link href={`/c/${c.batch}/${c.mint}`}>{c.symbol}</Link></b>
                        <span className="muted small">grades {fmtUtc(c.at + 24 * 3600)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <Link href="/calls" className="button outline-strong">Open the full track record →</Link>
            </div>
          </div>
          <p className="window-foot">Calls from CoinGecko <code>new_pools</code> · graded with CoinGecko hourly OHLCV · sha256 of each batch in a Solana memo</p>
        </section>
      )}

      {/* ---------- Features ---------- */}
      <section className="section">
        <h2 className="section-title center">Three things you can try<br /><span className="dim">in ten seconds.</span></h2>
        <div className="features">
          <FeatureCard
            badge="HOT"
            icon="shield"
            tag="You check"
            title="Pre-swap safety check"
            body="An 11-point check in plain words, a 0–100 score and a verdict. If it looks OK, swap via Jupiter right here or share it as a Blink. High-risk tokens are blocked."
            href={`/?token=${DEMO_SAFE}#check`}
            cta="Check JUP"
          >
            {jup && (
              <div className={`mini-verdict verdict-${jup.verdict}`}>
                <span className="mini-score">{jup.score}</span>
                <span>
                  <b>{jup.symbol}</b> · {jup.verdict.replace("-", " ")}
                  <br />
                  <span className="muted small">Liquidity {usd(jup.liquidityUsd)} · 24h vol {usd(jup.volume24hUsd)}</span>
                </span>
              </div>
            )}
          </FeatureCard>
          <FeatureCard
            badge="NEW"
            icon="ok"
            tag="You verify"
            title="A score with receipts"
            body="Every hour SolBuddy calls the newest Solana tokens and writes the calls on Solana. 24 hours later it grades itself in public. New tokens show real odds: how often tokens like this crashed."
            href="/calls"
            cta="See the track record"
          >
            {red && red.graded > 0 && (
              <div className="mini-verdict verdict-high-risk">
                <span className="mini-score">{Math.round((red.crashRate ?? 0) * 100)}%</span>
                <span><b>of tokens called red</b> crashed within 24h ({red.graded} graded)</span>
              </div>
            )}
          </FeatureCard>
          <FeatureCard
            icon="gift"
            tag="You come back"
            title="Weekly check-up + Wrapped"
            body="Your wallet graded A–F every week: value, 7-day change, what helped, what hurt, which holdings look risky. Shareable card, delivered on Telegram on Mondays."
            href="/wallet"
            cta="See my week"
          >
            <div className="mini-grades" aria-hidden="true">
              {["A", "B", "C", "D", "F"].map((g) => (
                <span key={g} className={`grade-chip grade-${g}`}>{g}</span>
              ))}
            </div>
          </FeatureCard>
        </div>
        <p className="also">
          Also:
          <Link href={`/replay?token=${DEMO_RUG}`} className="chip"><Icon name="rewind" size={16} /> Rug Replay</Link>
          <Link href="/piggy" className="chip"><Icon name="piggy" size={16} /> Piggy bank (DCA)</Link>
          <Link href={`/t/${DEMO_SAFE}`} className="chip"><Icon name="share" size={16} /> Ask SolBuddy links</Link>
          <Link href="/wallet" className="chip"><Icon name="send" size={16} /> Telegram digest</Link>
        </p>
      </section>

      {/* ---------- Numbers strip (facts about the product, no made-up stats) ---------- */}
      <section className="numbers glass" aria-label="SolBuddy at a glance">
        <div><b>11</b><span>safety checks per token</span></div>
        <div><b>{board ? board.calls.toLocaleString() : "Hourly"}</b><span>{board ? "tokens called, on-chain receipts" : "calls on new tokens, on-chain receipts"}</span></div>
        <div><b>1 tap</b><span>to buy or save via Blink</span></div>
        <div><b>Mon 8:00</b><span>weekly digest (Vietnam time)</span></div>
      </section>

      {/* ---------- The checker tool ---------- */}
      <Suspense>
        <Checker />
      </Suspense>

      {/* ---------- The loop ---------- */}
      <section className="section">
        <h2 className="section-title center">Check, buy, track,<br /><span className="dim">come back every week.</span></h2>
        <ol className="loop">
          <li className="glass"><Icon name="shield" size={22} /><b>Check</b><span>Paste a token. Get a score and reasons in plain words.</span></li>
          <li className="glass"><Icon name="swap" size={22} /><b>Buy or save</b><span>Swap via Jupiter or a Blink. Or add it to your weekly piggy bank.</span></li>
          <li className="glass"><Icon name="chart" size={22} /><b>Track</b><span>See your wallet&apos;s health grade and what moved it this week.</span></li>
          <li className="glass"><Icon name="send" size={22} /><b>Come back</b><span>Monday digest on Telegram with a one-tap Blink for your next saving.</span></li>
        </ol>
      </section>

      {/* ---------- What we check ---------- */}
      <section className="section">
        <h2 className="section-title center">What every safety check<br /><span className="dim">looks at.</span></h2>
        <ul className="check-grid">
          {CHECKS.map((c) => (
            <li key={c.title} className="glass">
              <Icon name="ok" size={18} />
              <span><b>{c.title}</b><br /><span className="muted small">{c.why}</span></span>
            </li>
          ))}
        </ul>
      </section>

      {/* ---------- Honest limits ---------- */}
      <section className="section">
        <h2 className="section-title center">What SolBuddy<br /><span className="dim">can&apos;t do.</span></h2>
        <div className="limits">
          <div className="glass"><b>It can&apos;t catch every scam</b><p className="muted small">The score is a set of simple, transparent rules on CoinGecko data. A clever scam can pass them.</p></div>
          <div className="glass"><b>Replay uses what has history</b><p className="muted small">Pool age, price change and volume are replayed hour by hour. Liquidity and holders have no hourly history, so they are left out.</p></div>
          <div className="glass"><b>The track record is young</b><p className="muted small">Calls started on 10 Dec 2026. Early crash rates rest on few tokens; the page always shows how many.</p></div>
          <div className="glass"><b>Weekly change is hold-based</b><p className="muted small">It assumes you held the same amounts all week. It is not a trade-by-trade PnL.</p></div>
        </div>
      </section>
    </>
  );
}
