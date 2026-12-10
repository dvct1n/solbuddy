import type { Metadata } from "next";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import ShareRow from "@/components/ShareRow";
import { getPlayerRound } from "@/lib/game";
import { botPick, roundCalls } from "@/lib/game-core";
import { APP_URL } from "@/lib/constants";

export const dynamic = "force-dynamic";

const valid = (round: string, wallet: string) => /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(round) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet);
const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;

function headline(me: { correct: number; counted: number; pending: number }, bot: { correct: number }) {
  if (me.pending) return "Picks locked. Results 24 hours after the round.";
  if (!me.counted) return "Round void: none of these tokens traded.";
  if (me.correct > bot.correct) return `Beat SolBuddy ${me.correct}–${bot.correct}`;
  if (me.correct === bot.correct) return `Tied with SolBuddy ${me.correct}–${bot.correct}`;
  return `SolBuddy won ${bot.correct}–${me.correct}`;
}

export async function generateMetadata({ params }: { params: Promise<{ round: string; wallet: string }> }): Promise<Metadata> {
  const { round, wallet } = await params;
  const r = valid(round, wallet) ? await getPlayerRound(round, wallet).catch(() => null) : null;
  const title = r ? `${short(wallet)}: ${headline(r.me, r.bot)} · Beat the Bot` : "Beat the Bot · SolBuddy";
  return { title, description: "Can you spot a rug better than SolBuddy? Picks signed by wallet and committed on Solana. Data provided by CoinGecko." };
}

export default async function PlayerRoundPage({ params }: { params: Promise<{ round: string; wallet: string }> }) {
  const { round, wallet } = await params;
  if (!valid(round, wallet)) return <p className="error">Not a Beat the Bot result.</p>;
  const r = await getPlayerRound(round, wallet);
  if (!r) return <p className="error">No picks from this wallet in that round.</p>;
  const calls = roundCalls(r.batch);
  const url = `${APP_URL}/play/${round}/${wallet}`;
  const h = headline(r.me, r.bot);
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Beat the Bot · {round.replace("T", " ")}:00 UTC</span>
        <h1>{h}</h1>
        <p>Player <code>{short(wallet)}</code> vs SolBuddy on {calls.length} fresh Solana tokens. Will each lose 70%+ within 24 hours?</p>
      </section>
      <section className="card">
        <div className="table-wrap"><table className="holdings">
          <thead><tr><th>Token</th><th>Player</th><th>SolBuddy</th><th>24h later</th></tr></thead>
          <tbody>
            {calls.map((c) => {
              const o = r.outcomes.get(c.mint);
              const truth = o?.result === "crashed" ? "C" : o?.result === "survived" ? "S" : null;
              const mark = (g: string) => (truth ? (g === truth ? " ✓" : " ✗") : "");
              return (
                <tr key={c.mint}>
                  <td><Link href={`/c/${round}/${c.mint}`}>${c.symbol.replace(/^\$/, "")}</Link></td>
                  <td>{r.entry.picks[c.mint] === "C" ? "Crash" : "Survive"}{mark(r.entry.picks[c.mint])}</td>
                  <td>{botPick(c) === "C" ? "Crash" : "Survive"}{mark(botPick(c))}</td>
                  <td>{!o ? "pending" : o.changePct == null ? (o.result === "no-data" ? "no data (void)" : "no trades (void)") : `${o.changePct >= 0 ? "+" : ""}${o.changePct.toFixed(0)}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        <p className="small muted">
          Signed by the player&apos;s wallet at {new Date(r.entry.at * 1000).toISOString().slice(11, 16)} UTC.{" "}
          {r.commit?.receipt ? <>All picks of this round are <a href={`https://solscan.io/tx/${r.commit.receipt.signature}${r.commit.receipt.cluster === "devnet" ? "?cluster=devnet" : ""}`} target="_blank" rel="noreferrer">committed on Solana ↗</a>.</> : "The picks are committed on Solana when the round closes."}
        </p>
        <ShareRow url={url} text={`${h} at spotting rugs on Solana. Your turn:`} />
        <p><Link className="button" href="/play">Play the current round</Link></p>
        <Attribution />
      </section>
    </>
  );
}
