import { NextRequest, NextResponse } from "next/server";
import { getSplit, refreshPayments } from "@/lib/split";

/** Which shares of a bill are paid, checked on Solana by each share's reference key. Cached 8 seconds at the CDN. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const split = await getSplit(id).catch(() => null);
  if (!split) return NextResponse.json({ error: "No bill with this link." }, { status: 404 });
  const paid = await refreshPayments(split);
  return NextResponse.json({ paid }, { headers: { "cache-control": "public, s-maxage=8, stale-while-revalidate=4" } });
}
