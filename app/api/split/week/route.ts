import { NextRequest, NextResponse } from "next/server";
import { SplitError, assertWallets, parseWallets, underLimit, weekPct } from "@/lib/split";
import { CoinGeckoError, getUsdcVndRate } from "@/lib/coingecko";

export const maxDuration = 60;

/**
 * KarmaSplit preview: each wallet's 7-day change in percent (never balances) and the USDC→VND rate from CoinGecko.
 * Body: { wallets: string[] } (2 to 6).
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  try {
    const body = (await req.json().catch(() => ({}))) as { wallets?: unknown };
    const wallets = parseWallets(body.wallets);
    if (!(await underLimit("week", ip, 30))) throw new SplitError("Too many previews from your connection this hour. Please wait a bit.", 429);
    await assertWallets(wallets).catch((e) => {
      if (e instanceof SplitError) throw e;
      throw new SplitError("We couldn't check the wallets on Solana right now. Please try again.", 502);
    });
    const [rate, results] = await Promise.all([getUsdcVndRate(), Promise.all(wallets.map(weekPct))]);
    return NextResponse.json(
      { vndPerUsdc: rate.vndPerUsdc, rateAt: rate.at, results: results.map((r) => ({ pct: r.pct, ok: r.ok, reason: r.reason ?? null })), source: "CoinGecko" },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    if (e instanceof SplitError || e instanceof CoinGeckoError) return NextResponse.json({ error: e.message }, { status: e.status >= 400 ? e.status : 502 });
    console.error("split week failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 502 });
  }
}
