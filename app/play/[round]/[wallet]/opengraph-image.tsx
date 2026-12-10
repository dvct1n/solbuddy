import { ImageResponse } from "next/og";
import { getPlayerRound } from "@/lib/game";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Beat the Bot result on SolBuddy";

export default async function Image({ params }: { params: Promise<{ round: string; wallet: string }> }) {
  const { round, wallet } = await params;
  const ok = /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(round) && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet);
  const r = ok ? await getPlayerRound(round, wallet).catch(() => null) : null;
  const me = r?.me, bot = r?.bot;
  const counted = r?.status === "counted";
  const graded = counted && me && !me.pending && me.counted > 0;
  const title = !r ? "Beat the Bot" : r.status === "not-counted" ? "Not counted" : !graded ? "Picks locked in" : me!.correct > bot!.correct ? "I beat SolBuddy" : me!.correct === bot!.correct ? "Tied with SolBuddy" : "SolBuddy won this one";
  const color = !graded ? "#bfe3ff" : me!.correct > bot!.correct ? "#14f195" : me!.correct === bot!.correct ? "#ffc94d" : "#ff5d6c";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "linear-gradient(180deg, #050a1c, #123271)", color: "#f3f6fc", padding: 64, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 30, color: "#a9bde0" }}>SolBuddy · Beat the Bot · {round.replace("T", " ")}:00 UTC</div>
        <div style={{ display: "flex", fontSize: 84, fontWeight: 800, marginTop: 36, color }}>{title}</div>
        {graded ? (
          <div style={{ display: "flex", fontSize: 120, fontWeight: 800, marginTop: 8 }}>{`${me!.correct} – ${bot!.correct}`}</div>
        ) : (
          <div style={{ display: "flex", fontSize: 44, marginTop: 24, color: "#cfdcf3" }}>Fresh Solana tokens. Crash or survive in 24h?</div>
        )}
        <div style={{ display: "flex", marginTop: "auto", fontSize: 26, color: "#a9bde0" }}>Picks signed by wallet, committed on Solana · Data provided by CoinGecko</div>
      </div>
    ),
    size,
  );
}
