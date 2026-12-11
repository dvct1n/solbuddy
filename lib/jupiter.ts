import "server-only";

const BASE = "https://api.jup.ag/swap/v1";

function headers(): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (process.env.JUPITER_API_KEY) h["x-api-key"] = process.env.JUPITER_API_KEY;
  return h;
}

/** Jupiter's answer in plain words; the raw body stays in the server log. */
async function jupError(step: "quote" | "swap", res: Response): Promise<Error> {
  const body = (await res.text()).slice(0, 300);
  console.error(`jupiter ${step} ${res.status}`, body);
  if (/NO_ROUTE|COULD_NOT_FIND_ANY_ROUTE|NOT_TRADABLE|TOKEN_NOT_TRADABLE/i.test(body))
    return new Error("Jupiter can't find a way to buy this token right now: there may not be enough liquidity. Try a smaller amount or another token.");
  if (res.status === 429) return new Error("Lots of swaps are being built right now. Please try again in a few seconds.");
  return new Error("Jupiter couldn't build this swap right now. Please try again.");
}

export type JupQuote = { inAmount: string; outAmount: string; priceImpactPct: string; [k: string]: unknown };

export async function getQuote(params: {
  inputMint: string;
  outputMint: string;
  amount: bigint; // in base units of inputMint
  slippageBps?: number;
}): Promise<JupQuote> {
  const qs = new URLSearchParams({
    inputMint: params.inputMint,
    outputMint: params.outputMint,
    amount: params.amount.toString(),
    slippageBps: String(params.slippageBps ?? 100),
    restrictIntermediateTokens: "true",
  });
  const res = await fetch(`${BASE}/quote?${qs}`, { headers: headers(), cache: "no-store" });
  if (!res.ok) throw await jupError("quote", res);
  return res.json();
}

/**
 * Returns a base64-encoded, unsigned VersionedTransaction for `userPublicKey` to sign, and the last block height at
 * which its blockhash is valid (so the app can tell "expired" the moment it happens).
 */
export async function buildSwapTransaction(quote: JupQuote, userPublicKey: string): Promise<{ transaction: string; lastValidBlockHeight: number | null }> {
  const res = await fetch(`${BASE}/swap`, {
    method: "POST",
    headers: headers(),
    cache: "no-store",
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey,
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: "auto",
    }),
  });
  if (!res.ok) throw await jupError("swap", res);
  const j = (await res.json()) as { swapTransaction: string; lastValidBlockHeight?: number };
  return { transaction: j.swapTransaction, lastValidBlockHeight: Number.isFinite(j.lastValidBlockHeight) ? Number(j.lastValidBlockHeight) : null };
}
