import { NextRequest, NextResponse } from "next/server";
import { SplitError, createSplit, underLimit, type CreateInput } from "@/lib/split";
import { CoinGeckoError } from "@/lib/coingecko";

export const maxDuration = 60;

/** Freeze a KarmaSplit bill: the VND rate, each wallet's weekly change and every share. Returns its id. */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  try {
    const body = (await req.json().catch(() => ({}))) as CreateInput;
    if (!(await underLimit("create", ip, 20))) throw new SplitError("Too many bills from your connection this hour. Please wait a bit.", 429);
    const split = await createSplit(body);
    return NextResponse.json({ id: split.id }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof SplitError || e instanceof CoinGeckoError) return NextResponse.json({ error: e.message }, { status: e.status >= 400 ? e.status : 502 });
    console.error("split create failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "We couldn't make the bill right now. Please try again." }, { status: 502 });
  }
}
