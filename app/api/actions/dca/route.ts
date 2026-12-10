import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { actionError, actionJson, optionsResponse, type ActionGetResponse } from "@/lib/actions";
import { checkToken } from "@/lib/safety";
import { buildSwapTransaction, getQuote } from "@/lib/jupiter";
import { APP_URL, MAX_WEEKLY_USD, MIN_WEEKLY_USD, USDC_MINT, isLikelyMint } from "@/lib/constants";

export const OPTIONS = optionsResponse;

function parse(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  const usdAmt = Number(req.nextUrl.searchParams.get("usd"));
  if (!isLikelyMint(mint)) return { error: "Missing or invalid ?mint=" } as const;
  if (mint === USDC_MINT) return { error: "Your piggy bank token is already USDC, nothing to swap." } as const;
  if (!(usdAmt >= MIN_WEEKLY_USD && usdAmt <= MAX_WEEKLY_USD)) return { error: `?usd must be between ${MIN_WEEKLY_USD} and ${MAX_WEEKLY_USD}` } as const;
  return { mint, usdAmt } as const;
}

export async function GET(req: NextRequest) {
  const p = parse(req);
  if ("error" in p) return actionError(p.error!);
  try {
    const r = await checkToken(p.mint);
    const body: ActionGetResponse = {
      type: "action",
      icon: `${APP_URL}/icon.svg`,
      title: `Piggy bank: save $${p.usdAmt} in ${r.symbol}`,
      description: `Your weekly savings slice. Swaps $${p.usdAmt} USDC into ${r.symbol} via Jupiter. ${r.symbol} safety score today: ${r.score}/100. Buying a small fixed amount every week (DCA) smooths out price swings. Data provided by CoinGecko.`,
      label: `Save $${p.usdAmt}`,
      ...(r.verdict === "high-risk"
        ? { disabled: true, error: { message: `Paused: ${r.symbol} looks high-risk this week.` } }
        : {}),
      links: {
        actions: [{ type: "transaction", label: `Save $${p.usdAmt} in ${r.symbol}`, href: `/api/actions/dca?mint=${p.mint}&usd=${p.usdAmt}` }],
      },
    };
    return actionJson(body);
  } catch (e: any) {
    return actionError(`Could not check this token: ${e?.message ?? e}`, 502);
  }
}

export async function POST(req: NextRequest) {
  const p = parse(req);
  if ("error" in p) return actionError(p.error!);
  let account: string;
  try {
    account = new PublicKey(((await req.json()) as { account: string }).account).toBase58();
  } catch {
    return actionError("Invalid 'account' in request body");
  }
  try {
    const r = await checkToken(p.mint);
    if (r.verdict === "high-risk") return actionError(`${r.symbol} looks high-risk this week, so the piggy bank is paused.`, 403);
    const quote = await getQuote({ inputMint: USDC_MINT, outputMint: p.mint, amount: BigInt(Math.round(p.usdAmt * 1e6)) });
    const transaction = await buildSwapTransaction(quote, account);
    return actionJson({ type: "transaction", transaction, message: `Saved $${p.usdAmt} into ${r.symbol}. 🐷` });
  } catch (e: any) {
    return actionError(`Could not build the swap: ${e?.message ?? e}`, 502);
  }
}
