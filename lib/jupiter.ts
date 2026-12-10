import "server-only";

const BASE = "https://api.jup.ag/swap/v1";

function headers(): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  if (process.env.JUPITER_API_KEY) h["x-api-key"] = process.env.JUPITER_API_KEY;
  return h;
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
  if (!res.ok) throw new Error(`Jupiter quote failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

/** Returns a base64-encoded, unsigned VersionedTransaction for `userPublicKey` to sign. */
export async function buildSwapTransaction(quote: JupQuote, userPublicKey: string): Promise<string> {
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
  if (!res.ok) throw new Error(`Jupiter swap failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const j = (await res.json()) as { swapTransaction: string };
  return j.swapTransaction;
}
