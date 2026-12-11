import { NextRequest } from "next/server";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { rpc } from "@/lib/solana";
import { actionError, actionJson, optionsResponse, type ActionGetResponse } from "@/lib/actions";
import { checkToken } from "@/lib/safety";
import { buildSwapTransaction, getQuote } from "@/lib/jupiter";
import { APP_URL, SOL_MINT, isLikelyMint } from "@/lib/constants";
import { usd } from "@/lib/scoring";

export const OPTIONS = optionsResponse;

/** Network fee, priority fee and a new token account rent (~0.002 SOL), rounded up. */
const FEE_BUFFER_SOL = 0.005;

const ICON: Record<string, string> = { "looks-ok": "🟢", "be-careful": "🟡", "high-risk": "🔴" };

export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  if (!isLikelyMint(mint)) return actionError("Missing or invalid ?mint=");
  try {
    const r = await checkToken(mint);
    const issues = r.checks.filter((c) => c.status === "bad" || c.status === "warn").slice(0, 3);
    const description = [
      `${ICON[r.verdict]} Safety score ${r.score}/100. ${r.headline}`,
      r.rugOdds ? (r.rugOdds.model ? `${Math.round(r.rugOdds.model.p * 100)}% chance to lose 70%+ within 24h, learned from SolBuddy's ${r.rugOdds.model.graded} on-chain-committed calls.` : `${Math.round(r.rugOdds.crashRate * 10)}/10 new tokens with a score like this crashed within 24h in SolBuddy's ${r.rugOdds.graded} on-chain-committed calls.`) : "",
      issues.length ? `Watch out: ${issues.map((i) => `${i.issue} (${i.value})`).join("; ")}.` : "",
      `Price ${usd(r.priceUsd)} · Liquidity ${usd(r.liquidityUsd)} · 24h vol ${usd(r.volume24hUsd)}.`,
      "Swap routed by Jupiter. Data provided by CoinGecko.",
    ]
      .filter(Boolean)
      .join("\n");
    const base = `/api/actions/swap?mint=${mint}`;
    const body: ActionGetResponse = {
      type: "action",
      icon: r.image && r.image.startsWith("https://") ? r.image : `${APP_URL}/icon.svg`,
      title: `Buy ${r.symbol} with a safety check`,
      description,
      label: `Buy ${r.symbol}`,
      ...(r.verdict === "high-risk"
        ? { disabled: true, error: { message: `Blocked by SolBuddy: ${r.symbol} looks high-risk.` } }
        : {}),
      links: {
        actions: [
          { type: "transaction", label: "0.05 SOL", href: `${base}&amount=0.05` },
          { type: "transaction", label: "0.1 SOL", href: `${base}&amount=0.1` },
          { type: "transaction", label: "0.25 SOL", href: `${base}&amount=0.25` },
          {
            type: "transaction",
            label: `Buy ${r.symbol}`,
            href: `${base}&amount={amount}`,
            parameters: [{ name: "amount", label: "SOL amount", type: "number", required: true, min: 0.001, max: 50 }],
          },
        ],
      },
    };
    return actionJson(body);
  } catch (e: any) {
    return actionError(`Could not check this token: ${e?.message ?? e}`, 502);
  }
}

export async function POST(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  const amount = Number(req.nextUrl.searchParams.get("amount"));
  if (!isLikelyMint(mint)) return actionError("Missing or invalid ?mint=");
  if (!(amount >= 0.001 && amount <= 50)) return actionError("Amount must be between 0.001 and 50 SOL");
  let account: string;
  try {
    account = new PublicKey(((await req.json()) as { account: string }).account).toBase58();
  } catch {
    return actionError("Invalid 'account' in request body");
  }
  try {
    // Re-check at signing time so a stale Blink can never buy a token that has since turned dangerous.
    const r = await checkToken(mint);
    if (r.verdict === "high-risk") return actionError(`${r.symbol} looks high-risk right now, so SolBuddy will not build this swap.`, 403);
    // A wallet without enough SOL would only get a cryptic simulation error from the wallet app: say it plainly.
    const balance = await rpc().getBalance(new PublicKey(account)).then((l) => l / LAMPORTS_PER_SOL).catch(() => null);
    if (balance != null && balance < amount + FEE_BUFFER_SOL) {
      return actionError(
        `This wallet has ${balance.toFixed(4)} SOL. Buying with ${amount} SOL needs about ${(amount + FEE_BUFFER_SOL).toFixed(3)} SOL including network fees. Add SOL or try a smaller amount.`,
        400,
      );
    }
    const quote = await getQuote({ inputMint: SOL_MINT, outputMint: mint, amount: BigInt(Math.round(amount * 1e9)) });
    const { transaction, lastValidBlockHeight } = await buildSwapTransaction(quote, account);
    return actionJson({
      type: "transaction",
      transaction,
      lastValidBlockHeight, // extra field: SolBuddy's own page uses it to spot an expired transaction; Blink clients ignore it
      message: `Swapping ${amount} SOL for ${r.symbol} via Jupiter (safety score ${r.score}/100).`,
    });
  } catch (e: any) {
    return actionError(e?.message ?? "Could not build the swap. Please try again.", 502);
  }
}
