import { Suspense } from "react";
import Link from "next/link";
import Checker from "@/components/Checker";
import Icon, { type IconName } from "@/components/Icon";
import ReplayChart from "@/components/ReplayChart";
import { checkToken, type SafetyReport } from "@/lib/safety";
import { replayToken, type ReplayReport } from "@/lib/replay";
import { usd } from "@/lib/scoring";

// The landing page shows real, cached CoinGecko data (refreshed every 10 minutes).
export const revalidate = 600;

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
  title,
  body,
  href,
  cta,
  children,
}: {
  badge?: "HOT" | "NEW";
  icon: IconName;
  title: string;
  body: string;
  href: string;
  cta: string;
  children?: React.ReactNode;
}) {
  return (
    <article className="feature glass">
      <div className="feature-head">
        <span className="feature-icon"><Icon name={icon} size={22} /></span>
        {badge && <span className={`badge badge-${badge.toLowerCase()}`}>{badge}</span>}
      </div>
      <h3>{title}</h3>
      <p className="muted">{body}</p>
      {children}
      <Link href={href} className="button secondary feature-cta">
        {cta} <Icon name="external" size={16} />
      </Link>
    </article>
  );
}

export default async function Home() {
  const [rug, jup] = await Promise.all([safe<ReplayReport>(replayToken(DEMO_RUG)), safe<SafetyReport>(checkToken(DEMO_SAFE))]);

  return (
    <>
      {/* ---------- Hero ---------- */}
      <section className="landing-hero">
        <a className="live-pill glass" href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">
          <span className="dot" aria-hidden="true" /> Live on Solana mainnet · Data by CoinGecko <Icon name="external" size={14} />
        </a>
        <h1>
          Check before you buy.
          <span className="grad">Save weekly. Know your wallet.</span>
        </h1>
        <p className="lede">
          SolBuddy is a Solana wallet companion for newcomers. It reads live CoinGecko onchain data, explains in plain words
          whether a token looks safe, lets you buy or save in one tap with Jupiter and Blinks, and sends you a weekly
          check-up on your wallet.
        </p>
        <div className="cta-row">
          <a href="#check" className="button"><Icon name="shield" size={18} /> Check a token</a>
          <Link href={`/replay?token=${DEMO_RUG}`} className="button secondary"><Icon name="rewind" size={18} /> Replay a rug</Link>
        </div>
        <p className="fineprint"><Icon name="ok" size={16} /> Mainnet. You sign every transaction. Not financial advice.</p>
      </section>

      {/* ---------- Live "window" preview: Rug Replay on LIBRA ---------- */}
      {rug && (
        <section className="window glass" aria-label="Live Rug Replay of LIBRA">
          <div className="window-bar">
            <span className="lights" aria-hidden="true"><i /><i /><i /></span>
            <code className="crumb">solbuddy / rug-replay / {rug.symbol}</code>
          </div>
          <div className="window-body">
            <dl className="window-stats">
              <div><dt>Peak price</dt><dd>{rug.peak ? usd(rug.peak.price) : "n/a"}</dd></div>
              <div><dt>Turned red</dt><dd className="bad">{rug.firstRed ? fmtUtc(rug.firstRed.t) : "never"}</dd></div>
              <div><dt>Crash (−70%)</dt><dd>{rug.crash ? fmtUtc(rug.crash.t) : "none"}</dd></div>
              <div><dt>Warning lead</dt><dd className="ok">{rug.leadHours != null ? `${rug.leadHours} hours` : "n/a"}</dd></div>
            </dl>
            <div className="window-chart">
              <p className="window-title">
                {rug.leadHours != null && rug.crash
                  ? `SolBuddy flagged ${rug.symbol} ${rug.leadHours}h before it fell ${rug.crash.dropPct.toFixed(0)}%`
                  : `${rug.symbol}, replayed hour by hour`}
              </p>
              <ReplayChart r={rug} />
              <p className="legend">
                <span><i style={{ background: "#30d158" }} /> looks OK</span>
                <span><i style={{ background: "#ffd60a" }} /> be careful</span>
                <span><i style={{ background: "#ff453a" }} /> high risk</span>
              </p>
            </div>
          </div>
          <p className="window-foot">Real hourly price history replayed through today&apos;s rules · Data: CoinGecko onchain OHLCV</p>
        </section>
      )}

      {/* ---------- Features ---------- */}
      <section className="section">
        <p className="kicker">What you get</p>
        <h2 className="section-title">Three things you can try in ten seconds</h2>
        <div className="features">
          <FeatureCard
            badge="HOT"
            icon="shield"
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
            badge="HOT"
            icon="rewind"
            title="Rug Replay"
            body="Paste a token that crashed. We replay its real hourly history and show when our score would have turned red, versus when it collapsed."
            href={`/replay?token=${DEMO_RUG}`}
            cta="Replay LIBRA"
          >
            {rug?.leadHours != null && (
              <div className="mini-verdict verdict-high-risk">
                <span className="mini-score">{rug.leadHours}h</span>
                <span><b>{rug.symbol}</b> · warned before the −{rug.crash!.dropPct.toFixed(0)}% crash</span>
              </div>
            )}
          </FeatureCard>
          <FeatureCard
            badge="NEW"
            icon="gift"
            title="Weekly check-up + Wrapped"
            body="Your wallet graded A–F every week: value, 7-day change, what helped, what hurt, risky tokens you avoided. Shareable card, delivered on Telegram on Mondays."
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
          <Link href="/piggy" className="chip"><Icon name="piggy" size={16} /> Piggy bank (DCA)</Link>
          <Link href={`/t/${DEMO_SAFE}`} className="chip"><Icon name="share" size={16} /> Ask SolBuddy links</Link>
          <Link href="/wallet" className="chip"><Icon name="send" size={16} /> Telegram digest</Link>
        </p>
      </section>

      {/* ---------- Numbers strip (facts about the product, no made-up stats) ---------- */}
      <section className="numbers glass" aria-label="SolBuddy at a glance">
        <div><b>11</b><span>safety checks per token</span></div>
        <div><b>8</b><span>CoinGecko endpoints in use</span></div>
        <div><b>1 tap</b><span>to buy or save via Blink</span></div>
        <div><b>Mon 8:00</b><span>weekly digest (Vietnam time)</span></div>
      </section>

      {/* ---------- The checker tool ---------- */}
      <Suspense>
        <Checker />
      </Suspense>

      {/* ---------- The loop ---------- */}
      <section className="section">
        <p className="kicker">How it works</p>
        <h2 className="section-title">Check, buy, track, come back</h2>
        <ol className="loop">
          <li className="glass"><Icon name="shield" size={22} /><b>Check</b><span>Paste a token. Get a score and reasons in plain words.</span></li>
          <li className="glass"><Icon name="swap" size={22} /><b>Buy or save</b><span>Swap via Jupiter or a Blink. Or add it to your weekly piggy bank.</span></li>
          <li className="glass"><Icon name="chart" size={22} /><b>Track</b><span>See your wallet&apos;s health grade and what moved it this week.</span></li>
          <li className="glass"><Icon name="send" size={22} /><b>Come back</b><span>Monday digest on Telegram with a one-tap Blink for your next saving.</span></li>
        </ol>
      </section>

      {/* ---------- What we check ---------- */}
      <section className="section">
        <p className="kicker">Under the hood</p>
        <h2 className="section-title">What every safety check looks at</h2>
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
        <p className="kicker">Honest limits</p>
        <h2 className="section-title">What SolBuddy can&apos;t do</h2>
        <div className="limits">
          <div className="glass"><b>It can&apos;t catch every scam</b><p className="muted small">The score is a set of simple, transparent rules on CoinGecko data. A clever scam can pass them.</p></div>
          <div className="glass"><b>Replay uses what has history</b><p className="muted small">Pool age, price change and volume are replayed hour by hour. Liquidity and holders have no hourly history, so they are left out.</p></div>
          <div className="glass"><b>Weekly change is hold-based</b><p className="muted small">It assumes you held the same amounts all week. It is not a trade-by-trade PnL.</p></div>
        </div>
      </section>
    </>
  );
}
