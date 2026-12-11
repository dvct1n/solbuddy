import { ImageResponse } from "next/og";
import { getDailyReport } from "@/lib/calls";
import { isDay, type Tally } from "@/lib/calls-core";
import { statusLine } from "./headline";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "SolBuddy daily rug report";

const pct = (t: Tally) => (t.graded ? `${Math.round((t.crashRate ?? 0) * 100)}%` : "n/a");

export default async function Image({ params }: { params: Promise<{ day: string }> }) {
  const { day } = await params;
  const r = isDay(day) ? await getDailyReport(day).catch(() => null) : null;
  const hr = r?.byVerdict["high-risk"];
  const flagged = r?.made["high-risk"] ?? 0;
  const box = (label: string, t: Tally | undefined, color: string, last = false) => (
    <div style={{ display: "flex", flexDirection: "column", background: "#151a26", borderRadius: 24, padding: "22px 30px", marginRight: last ? 0 : 22, flex: 1 }}>
      <div style={{ display: "flex", fontSize: 26, color: "#8e9ab8" }}>{label}</div>
      <div style={{ display: "flex", fontSize: 64, fontWeight: 800, color }}>{t ? pct(t) : "n/a"}</div>
      <div style={{ display: "flex", fontSize: 22, color: "#8e9ab8" }}>{t?.graded ? `${t.crashed} of ${t.graded} graded crashed` : "none graded"}</div>
    </div>
  );
  const top = r?.calledIt.slice(0, 3).map((c) => `$${c.symbol} ${c.outcome.changePct?.toFixed(0) ?? ""}%`).join("   ") ?? "";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b0d13", color: "#e8ecf7", padding: 60, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 30, color: "#8e9ab8" }}>{`SolBuddy daily rug report · ${day} UTC`}</div>
        <div style={{ display: "flex", fontSize: 52, fontWeight: 800, marginTop: 18, lineHeight: 1.1 }}>
          {flagged ? `Flagged ${flagged} high-risk. ${hr?.graded ? `${hr.crashed} of ${hr.graded} graded crashed.` : "None graded yet."}` : "Rug report"}
        </div>
        <div style={{ display: "flex", marginTop: 28 }}>
          {box("High risk", hr, "#ff5d6c")}
          {box("Be careful", r?.byVerdict["be-careful"], "#ffc94d")}
          {box("Looks OK", r?.byVerdict["looks-ok"], "#14f195", true)}
        </div>
        <div style={{ display: "flex", marginTop: 22, fontSize: 24, color: "#8e9ab8" }}>{r ? statusLine(r) : ""}</div>
        <div style={{ display: "flex", marginTop: 14, fontSize: 28, color: "#ff8a95" }}>{top ? `Called it: ${top}` : ""}</div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 21, color: "#8e9ab8" }}>
          Crash = under 30% of call price at 24h · hashed on Solana first · Data provided by CoinGecko
        </div>
      </div>
    ),
    size,
  );
}
