import { NextRequest, NextResponse } from "next/server";
import { getEntry, getRoundText, submitPicks } from "@/lib/game";

export const dynamic = "force-dynamic";

// POST: submit signed picks for an open round. GET ?round=&wallet=: a player's entry. GET ?round=&format=text: the
// exact text committed on Solana for a closed round.
export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const r = await submitPicks({ round: body?.round, wallet: body?.wallet, picks: body?.picks, signature: body?.signature });
  return r.ok ? NextResponse.json({ ok: true, entry: r.entry }) : NextResponse.json({ error: r.error }, { status: r.status });
}

export async function GET(req: NextRequest) {
  const round = req.nextUrl.searchParams.get("round") ?? "";
  if (req.nextUrl.searchParams.get("format") === "text") {
    const t = await getRoundText(round);
    return t ? new Response(t, { headers: { "content-type": "text/plain; charset=utf-8" } }) : NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return NextResponse.json({ error: "bad wallet" }, { status: 400 });
  return NextResponse.json({ entry: await getEntry(round, wallet) });
}
