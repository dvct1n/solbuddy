import "server-only";
import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { SOL_MINT } from "./constants";

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

export function rpc(): Connection {
  return new Connection(process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com", "confirmed");
}

export function isValidPubkey(s: string): boolean {
  try {
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

export type Holding = { mint: string; amount: number };

/**
 * Read a wallet's SOL + SPL token balances directly from Solana mainnet. `partial` is true when the Token-2022 read
 * failed: the wallet may hold tokens we could not see, so callers must not treat the result as the whole wallet.
 */
export async function getWalletHoldings(owner: string): Promise<{ holdings: Holding[]; partial: boolean }> {
  const conn = rpc();
  const pk = new PublicKey(owner);
  let partial = false;
  const [lamports, classic, t22] = await Promise.all([
    conn.getBalance(pk),
    conn.getParsedTokenAccountsByOwner(pk, { programId: TOKEN_PROGRAM }),
    conn.getParsedTokenAccountsByOwner(pk, { programId: TOKEN_2022_PROGRAM }).catch(() => {
      partial = true;
      return { value: [] as any[] };
    }),
  ]);
  const byMint = new Map<string, number>();
  for (const acc of [...classic.value, ...t22.value]) {
    const info = (acc.account.data as any).parsed?.info;
    const amt = Number(info?.tokenAmount?.uiAmountString ?? 0);
    if (!info?.mint || !(amt > 0)) continue;
    byMint.set(info.mint, (byMint.get(info.mint) ?? 0) + amt);
  }
  const sol = lamports / LAMPORTS_PER_SOL;
  if (sol > 0) byMint.set(SOL_MINT, (byMint.get(SOL_MINT) ?? 0) + sol);
  return { holdings: [...byMint.entries()].map(([mint, amount]) => ({ mint, amount })), partial };
}

/** SOL and one SPL token's balance (UI units) of a wallet, for "enough funds?" checks before building a transaction. */
export async function getSolAndTokenBalance(owner: string, mint: string): Promise<{ sol: number; token: number }> {
  const conn = rpc();
  const pk = new PublicKey(owner);
  const [lamports, accs] = await Promise.all([
    conn.getBalance(pk),
    conn.getParsedTokenAccountsByOwner(pk, { mint: new PublicKey(mint) }),
  ]);
  const token = accs.value.reduce((sum, a) => sum + Number((a.account.data as any).parsed?.info?.tokenAmount?.uiAmountString ?? 0), 0);
  return { sol: lamports / LAMPORTS_PER_SOL, token };
}
