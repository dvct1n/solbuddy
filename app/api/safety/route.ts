import { NextRequest, NextResponse } from "next/server";
import { checkToken, resolveMintDetailed } from "@/lib/safety";
import { CoinGeckoError } from "@/lib/coingecko";

// Vercel's CDN keeps a good answer for a minute and serves it (while refreshing) for 5 more, so a crowd checking the
// same token costs one CoinGecko lookup. Errors are never cached.
const CACHE = { "cache-control": "public, s-maxage=60, stale-while-revalidate=300" };
const NO_STORE = { "cache-control": "no-store" };

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("token")?.trim();
  if (!q) return NextResponse.json({ error: "Type a token name, symbol or address first." }, { status: 400 });
  try {
    const { mint, guessed } = await resolveMintDetailed(q);
    if (!mint) return NextResponse.json({ error: `We couldn't find a Solana token called "${q.slice(0, 60)}". Check the spelling or paste its address.` }, { status: 404, headers: NO_STORE });
    const report = await checkToken(mint);
    // A name looked up while CoinGecko's coin search was failing is a best guess: shown to this person, never cached.
    return NextResponse.json(report, { headers: guessed ? NO_STORE : CACHE });
  } catch (e) {
    const status = e instanceof CoinGeckoError ? e.status : 502;
    const error =
      status === 404
        ? "CoinGecko has no trading data for this token yet. It may not be traded anywhere."
        : status === 400
          ? "That doesn't look like a Solana token address. Paste the full address or type a symbol like JUP."
          : e instanceof CoinGeckoError
            ? e.message
            : "Something went wrong while checking this token. Please try again.";
    return NextResponse.json({ error }, { status: status === 404 || status === 400 ? status : 502 });
  }
}
