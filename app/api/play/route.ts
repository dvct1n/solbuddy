import { NextRequest, NextResponse } from "next/server";
import { getEntry, getRoundText, isOpen, submitPicks } from "@/lib/game";
import { getBatch } from "@/lib/calls";

export const dynamic = "force-dynamic";

// POST: submit signed picks for an open round. GET ?round=&wallet=: whether a wallet played (its picks only once the
// round has closed). GET ?round=&format=text: the exact text committed on Solana, once the round is committed.
export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  }
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  const r = await submitPicks({ round: body?.round, wallet: body?.wallet, picks: body?.picks, signature: body?.signature, start: body?.start }, ip);
  return r.ok ? NextResponse.json({ ok: true, entry: r.entry }) : NextResponse.json({ error: r.error }, { status: r.status });
}

export async function GET(req: NextRequest) {
  const round = req.nextUrl.searchParams.get("round") ?? "";
  if (req.nextUrl.searchParams.get("format") === "text") {
    const t = await getRoundText(round);
    return t
      ? new Response(t, { headers: { "content-type": "text/plain; charset=utf-8" } })
      : NextResponse.json({ error: "not committed yet: picks stay hidden until the round closes and its memo lands on Solana" }, { status: 404 });
  }
  const wallet = req.nextUrl.searchParams.get("wallet") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(wallet)) return NextResponse.json({ error: "bad wallet" }, { status: 400 });
  const entry = await getEntry(round, wallet);
  if (!entry) return NextResponse.json({ entry: null });
  const batch = await getBatch(round);
  // While the round is open nobody's picks are shown, so a late player can't copy anyone.
  if (!batch || isOpen(batch, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ entry: { wallet: entry.wallet, at: entry.at, start: entry.start, hidden: true } });
  }
  return NextResponse.json({ entry });
}
