import { NextRequest, NextResponse } from "next/server";
import { checkToken, resolveMint } from "@/lib/safety";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("token")?.trim();
  if (!q) return NextResponse.json({ error: "Pass ?token=<mint address or symbol>" }, { status: 400 });
  try {
    const mint = await resolveMint(q);
    if (!mint) return NextResponse.json({ error: `No Solana token found for "${q}"` }, { status: 404 });
    return NextResponse.json(await checkToken(mint));
  } catch (e: any) {
    const status = e?.status === 404 ? 404 : 502;
    return NextResponse.json(
      { error: status === 404 ? "CoinGecko has no onchain data for this token." : String(e?.message ?? e) },
      { status },
    );
  }
}
