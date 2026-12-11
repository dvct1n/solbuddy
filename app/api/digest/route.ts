import { NextRequest, NextResponse } from "next/server";
import { buildDigest } from "@/lib/digest";
import { isValidPubkey } from "@/lib/solana";
import { CoinGeckoError } from "@/lib/coingecko";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet")?.trim() ?? "";
  if (!isValidPubkey(wallet)) return NextResponse.json({ error: "That isn't a Solana wallet address. It should be 32 to 44 letters and numbers, like the one in your wallet app." }, { status: 400 });
  const p = req.nextUrl.searchParams;
  const piggy =
    p.get("pmint") && p.get("ptarget")
      ? {
          mint: p.get("pmint")!,
          symbol: p.get("psymbol") ?? "",
          name: p.get("pname") ?? "My goal",
          targetUsd: Number(p.get("ptarget")),
          weeklyUsd: Number(p.get("pweekly") ?? 0),
        }
      : null;
  try {
    // The CDN keeps a digest for 2 minutes (then serves it while refreshing), so a crowd opening the same wallet costs
    // one Solana RPC read. Errors are never cached.
    const d = await buildDigest(wallet, piggy);
    // A digest missing data because CoinGecko failed is shown to this person only, never cached for others.
    const cache = d.partial ? "no-store" : "public, s-maxage=120, stale-while-revalidate=600";
    return NextResponse.json(d, { headers: { "cache-control": cache } });
  } catch (e) {
    console.error("digest failed", e instanceof Error ? e.message : e);
    const msg = e instanceof CoinGeckoError ? e.message : "We couldn't read this wallet from Solana right now. Please try again in a moment.";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
