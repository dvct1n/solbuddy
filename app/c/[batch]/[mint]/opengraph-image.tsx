import { ImageResponse } from "next/og";
import { getCall } from "@/lib/calls";
import { OUTCOME_HOURS } from "@/lib/calls-core";
import { isLikelyMint } from "@/lib/constants";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "SolBuddy call with on-chain receipt";

const COLORS = { "looks-ok": "#14f195", "be-careful": "#ffc94d", "high-risk": "#ff5d6c" } as const;

export default async function Image({ params }: { params: Promise<{ batch: string; mint: string }> }) {
  const { batch, mint } = await params;
  const c = /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(batch) && isLikelyMint(mint) ? await getCall(batch, mint).catch(() => null) : null;
  const v = c?.call.verdict ?? "be-careful";
  const color = COLORS[v];
  const o = c?.outcome;
  const after = o ? (o.changePct == null ? (o.result === "no-data" ? "no data" : "no trades") : `${o.changePct >= 0 ? "+" : ""}${o.changePct.toFixed(0)}%`) : "pending";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b0d13", color: "#e8ecf7", padding: 64, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 30, color: "#8e9ab8" }}>SolBuddy · Proof-of-Call</div>
        <div style={{ display: "flex", fontSize: 76, fontWeight: 800, marginTop: 28 }}>{c ? `We called $${c.call.symbol}` : "SolBuddy call"}</div>
        <div style={{ display: "flex", fontSize: 64, fontWeight: 800, color }}>{c ? `${v.replace("-", " ").toUpperCase()} · ${c.call.score}/100` : ""}</div>
        <div style={{ display: "flex", marginTop: 40 }}>
          <div style={{ display: "flex", flexDirection: "column", background: "#151a26", borderRadius: 24, padding: "20px 32px", marginRight: 24 }}>
            <div style={{ display: "flex", fontSize: 24, color: "#8e9ab8" }}>Called at</div>
            <div style={{ display: "flex", fontSize: 40, fontWeight: 700 }}>{c ? new Date(c.call.at * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC" : ""}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", background: "#151a26", borderRadius: 24, padding: "20px 32px" }}>
            <div style={{ display: "flex", fontSize: 24, color: "#8e9ab8" }}>{`${OUTCOME_HOURS}h later`}</div>
            <div style={{ display: "flex", fontSize: 40, fontWeight: 700, color: o && (o.changePct ?? 0) < 0 ? "#ff5d6c" : "#14f195" }}>{after}</div>
          </div>
        </div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 24, color: "#8e9ab8" }}>Committed on Solana before the outcome · Data provided by CoinGecko</div>
      </div>
    ),
    size,
  );
}
