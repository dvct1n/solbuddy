import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { getSolAndTokenBalance } from "@/lib/solana";
import { actionError, actionJson, optionsResponse, type ActionGetResponse } from "@/lib/actions";
import { checkToken } from "@/lib/safety";
import { buildSwapTransaction, getQuote } from "@/lib/jupiter";
import { APP_URL, MAX_WEEKLY_USD, MIN_WEEKLY_USD, USDC_MINT, isLikelyMint } from "@/lib/constants";

export const OPTIONS = optionsResponse;

/** Network fee, priority fee and a new token account rent (~0.002 SOL), rounded up. */
const FEE_BUFFER_SOL = 0.005;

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
    // Say plainly when the wallet can't pay, instead of a cryptic failure inside the wallet app.
    const bal = await getSolAndTokenBalance(account, USDC_MINT).catch(() => null);
    if (bal && bal.token < p.usdAmt) {
      return actionError(`This wallet has $${bal.token.toFixed(2)} USDC. This week's deposit needs $${p.usdAmt} USDC. Add USDC to your wallet first.`, 400);
    }
    if (bal && bal.sol < FEE_BUFFER_SOL) {
      return actionError(`This wallet has ${bal.sol.toFixed(4)} SOL. Solana needs about ${FEE_BUFFER_SOL} SOL for network fees. Add a little SOL first.`, 400);
    }
    const quote = await getQuote({ inputMint: USDC_MINT, outputMint: p.mint, amount: BigInt(Math.round(p.usdAmt * 1e6)) });
    const { transaction, lastValidBlockHeight } = await buildSwapTransaction(quote, account);
    return actionJson({ type: "transaction", transaction, lastValidBlockHeight, message: `Saved $${p.usdAmt} into ${r.symbol}. 🐷` });
  } catch (e: any) {
    return actionError(e?.message ?? "Could not build the swap. Please try again.", 502);
  }
}
