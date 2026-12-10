import { ImageResponse } from "next/og";
import { NextRequest } from "next/server";
import { buildDigest } from "@/lib/digest";
import { isValidPubkey } from "@/lib/solana";

export const maxDuration = 60;

const GRADE_COLOR: Record<string, string> = { A: "#14f195", B: "#7ee787", C: "#ffc94d", D: "#ff9f43", F: "#ff5d6c" };

// Weekly "Wrapped" share card for a wallet (PNG, 1200x630). All numbers are computed here from live data.
export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
  if (!isValidPubkey(wallet)) return new Response("bad wallet", { status: 400 });
  const d = await buildDigest(wallet);
  const g = d.health.grade;
  const ch = d.change7dPct;
  // Every number on the card comes from live data for this wallet. Nothing is read from the URL except the address.
  const riskyHeld = d.warnings.length;
  const stat = (label: string, value: string, color = "#e8ecf7") => (
    <div style={{ display: "flex", flexDirection: "column", background: "#131a2e", borderRadius: 24, padding: "20px 28px", marginRight: 20, flex: 1 }}>
      <div style={{ display: "flex", fontSize: 24, color: "#8e9ab8" }}>{label}</div>
      <div style={{ display: "flex", fontSize: 48, fontWeight: 800, color }}>{value}</div>
    </div>
  );
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "linear-gradient(135deg,#0b1020,#1a1240)", color: "#e8ecf7", padding: 56, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 30, color: "#8e9ab8" }}>{`My SolBuddy week · ${wallet.slice(0, 4)}…${wallet.slice(-4)}`}</div>
        <div style={{ display: "flex", alignItems: "center", marginTop: 24 }}>
          <div style={{ display: "flex", width: 200, height: 200, borderRadius: 100, border: `10px solid ${GRADE_COLOR[g]}`, alignItems: "center", justifyContent: "center", fontSize: 130, fontWeight: 900, color: GRADE_COLOR[g] }}>{g}</div>
          <div style={{ display: "flex", flexDirection: "column", marginLeft: 40 }}>
            <div style={{ display: "flex", fontSize: 56, fontWeight: 800 }}>{`Wallet health ${d.health.score}/100`}</div>
            <div style={{ display: "flex", fontSize: 30, color: "#8e9ab8", marginTop: 8 }}>{d.health.reasons[0]?.text ?? ""}</div>
          </div>
        </div>
        <div style={{ display: "flex", marginTop: 40 }}>
          {stat("7-day change", ch == null ? "n/a" : `${ch >= 0 ? "+" : ""}${ch.toFixed(1)}%`, ch != null && ch < 0 ? "#ff5d6c" : "#14f195")}
          {stat("Best token", d.bestMover ? `${d.bestMover.symbol} +${d.bestMover.change7dPct!.toFixed(0)}%` : "n/a")}
          {stat("High-risk tokens held", String(riskyHeld), riskyHeld ? "#ff5d6c" : "#14f195")}
          {stat("Piggy bank", d.piggy ? `${d.piggy.progressPct.toFixed(0)}%` : "not set")}
        </div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 22, color: "#8e9ab8" }}>Data provided by CoinGecko · solbuddy on Solana</div>
      </div>
    ),
    { width: 1200, height: 630, headers: { "cache-control": "public, max-age=3600" } },
  );
}
