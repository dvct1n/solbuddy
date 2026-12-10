import { ImageResponse } from "next/og";
import { checkToken } from "@/lib/safety";
import { isLikelyMint } from "@/lib/constants";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "SolBuddy token safety score";

const COLORS = { "looks-ok": "#14f195", "be-careful": "#ffc94d", "high-risk": "#ff5d6c" } as const;
const LABEL = { "looks-ok": "LOOKS OK", "be-careful": "BE CAREFUL", "high-risk": "HIGH RISK" } as const;

// Satori only renders PNG/JPEG reliably, so inline the token logo as a data URL when it is one of those.
async function logoDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { headers: { accept: "image/png,image/jpeg" } });
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !/image\/(png|jpeg)/.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

export default async function Image({ params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  let r;
  try {
    r = isLikelyMint(mint) ? await checkToken(mint) : null;
  } catch {
    r = null;
  }
  const c = r ? COLORS[r.verdict] : "#8e9ab8";
  const logo = await logoDataUrl(r?.image ?? null);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#0b1020", color: "#e8ecf7", padding: 64, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", fontSize: 32, color: "#8e9ab8" }}>Ask SolBuddy · is it safe to buy?</div>
        <div style={{ display: "flex", alignItems: "center", marginTop: 40 }}>
          {logo ? <img src={logo} width={120} height={120} style={{ borderRadius: 60, marginRight: 32 }} /> : null}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", fontSize: 80, fontWeight: 800 }}>{r ? r.symbol : "Unknown token"}</div>
            <div style={{ display: "flex", fontSize: 28, color: "#8e9ab8" }}>{r ? r.name : "Not a token we could check"}</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", marginLeft: "auto", border: `6px solid ${c}`, borderRadius: 32, padding: "16px 40px" }}>
            <div style={{ display: "flex", fontSize: 120, fontWeight: 900, color: c }}>{r ? r.score : "?"}</div>
            <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: c }}>{r ? LABEL[r.verdict] : ""}</div>
          </div>
        </div>
        <div style={{ display: "flex", fontSize: 34, marginTop: 40, lineHeight: 1.3 }}>{r ? r.headline : ""}</div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 24, color: "#8e9ab8" }}>Data provided by CoinGecko · Swaps via Jupiter on Solana</div>
      </div>
    ),
    size,
  );
}
