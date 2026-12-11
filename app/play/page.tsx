import type { Metadata } from "next";
import Link from "next/link";
import Attribution from "@/components/Attribution";
import Icon from "@/components/Icon";
import PlayRound, { type RoundToken } from "@/components/PlayRound";
import { getBatch, getPublicRecord } from "@/lib/calls";
import { OUTCOME_HOURS } from "@/lib/calls-core";
import { getGameBoard, isOpen } from "@/lib/game";
import { isRanked, MIN_RANKED_ROUNDS } from "@/lib/game-core";
import { PICK_WINDOW_HOURS, ROUND_SIZE, roundCalls } from "@/lib/game-core";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Beat the Bot · SolBuddy",
  description: "Can you spot a rug better than SolBuddy? Every hour: 5 fresh Solana tokens from CoinGecko. Call crash or survive, sign with your wallet, results in 24 hours.",
};

const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const solscan = (sig: string, cluster?: string) => `https://solscan.io/tx/${sig}${cluster === "devnet" ? "?cluster=devnet" : ""}`;

export default async function PlayPage() {
  const now = Math.floor(Date.now() / 1000);
  const rec = await getPublicRecord();
  const latest = rec?.batches.find((b) => b.receipt);
  const batch = latest ? await getBatch(latest.id) : null;
  const open = batch && isOpen(batch, now) ? batch : null;
  const tokens: RoundToken[] = open
    ? roundCalls(open).map((c) => ({ mint: c.mint, symbol: c.symbol, score: c.score, verdict: c.verdict, liquidityUsd: c.liquidityUsd, priceUsd: c.priceUsd, source: c.source, reasons: c.reasons, ...(c.launch != null ? { launch: c.launch } : {}) }))
    : [];
  const board = await getGameBoard();

  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="target" size={16} /> Beat the Bot</span>
        <h1>Can you spot a rug better than SolBuddy?</h1>
        <p>
          Every hour, up to {ROUND_SIZE} fresh Solana tokens from CoinGecko. Call each one: crash (loses 70%+ in {OUTCOME_HOURS}h) or survive?
          Sign with your wallet, free. {OUTCOME_HOURS} hours later we see who was right.
        </p>
      </section>

      <section className="card">
        {open && tokens.length ? (
          <PlayRound round={open.id} closesAt={open.at + PICK_WINDOW_HOURS * 3600} tokens={tokens} serverNow={now} />
        ) : (
          <p>The next round opens at the next hourly run (a few minutes past the hour). Come back then.</p>
        )}
        <p className="small muted">
          Fair play: you are graded on the {OUTCOME_HOURS} hours from the next full hour after you sign, and SolBuddy on the same hours, so nobody
          wins on moves they could already see. Picks stay hidden while the round is open, then all of them are hashed onto Solana together.
          SolBuddy&apos;s pick is the verdict it committed on Solana when the token was called: &quot;high risk&quot; means crash. Tokens nobody traded
          in the 24 hours are void for everyone. At most 3 wallets per network per round, and the leaderboard ranks players after {MIN_RANKED_ROUNDS} graded
          rounds. Not financial advice; this is a forecasting game, nothing is bought or bet.
        </p>
      </section>

      <section className="card">
        <h2>Leaderboard</h2>
        {!board || !board.leaderboard.length ? (
          <p className="muted">No graded rounds yet. Be the first name here.</p>
        ) : (
          <div className="table-wrap"><table className="holdings">
            <thead><tr><th>#</th><th>Player</th><th>Correct</th><th>Graded rounds</th><th>vs SolBuddy (W-T-L)</th></tr></thead>
            <tbody>
              {board.leaderboard.slice(0, 20).map((p, i) => (
                <tr key={p.wallet}>
                  <td>{isRanked(p) ? i + 1 : <span className="muted small" title={`Ranked after ${MIN_RANKED_ROUNDS} graded rounds`}>new</span>}</td>
                  <td><code>{short(p.wallet)}</code></td>
                  <td>{p.correct}/{p.counted}</td>
                  <td>{p.graded ?? 0}{p.rounds > (p.graded ?? 0) ? <span className="muted small"> (+{p.rounds - (p.graded ?? 0)} pending)</span> : null}</td>
                  <td>{p.wins}-{p.ties}-{p.losses}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>

      {board && board.rounds.length > 0 && (
        <section className="card">
          <h2>Recent rounds</h2>
          <div className="table-wrap"><table className="holdings">
            <thead><tr><th>Round</th><th>Players</th><th title="SolBuddy on the 24h from the first full hour after the round">SolBuddy</th><th>Picks on Solana</th></tr></thead>
            <tbody>
              {board.rounds.map((r) => (
                <tr key={r.round}>
                  <td>{r.round.replace("T", " ")}:00</td>
                  <td>{r.players}</td>
                  <td>{r.bot.pending ? "grading…" : `${r.bot.correct}/${r.bot.counted}`}</td>
                  <td>
                    {r.receipt ? <a href={solscan(r.receipt.signature, r.receipt.cluster)} target="_blank" rel="noreferrer">memo ↗</a> : "n/a"}
                    {" · "}<a href={`/api/play?round=${r.round}&format=text`}>picks</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </section>
      )}

      <section className="card">
        <p className="small muted">
          How SolBuddy itself is doing: <Link href="/calls">the full track record</Link>.
        </p>
        <Attribution />
      </section>
    </>
  );
}
