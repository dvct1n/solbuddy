import { NextRequest, NextResponse } from "next/server";
import { replayToken } from "@/lib/replay";
import { resolveMint } from "@/lib/safety";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("token")?.trim();
  if (!q) return NextResponse.json({ error: "Pass ?token=<mint address or symbol>" }, { status: 400 });
  try {
    const mint = await resolveMint(q);
    if (!mint) return NextResponse.json({ error: `No Solana token found for "${q}"` }, { status: 404 });
    return NextResponse.json(await replayToken(mint));
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: e?.status === 404 ? 404 : 502 });
  }
}
