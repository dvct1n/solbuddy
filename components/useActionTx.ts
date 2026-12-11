"use client";
import { useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";
import { getJson, walletError } from "./friendly";

/** Calls one of our Solana Action endpoints, then signs and sends the returned transaction. */
export function useActionTx() {
  const { connection } = useConnection();
  const { publicKey, sendTransaction } = useWallet();
  const [status, setStatus] = useState<{ state: "idle" | "working" | "done" | "error"; msg?: string; sig?: string }>({
    state: "idle",
  });

  async function run(actionUrl: string, text?: { building?: string; failed?: string; precheck?: (wallet: string) => Promise<string | null> }) {
    if (!publicKey) {
      setStatus({ state: "error", msg: "Connect your wallet first (button at the top right)." });
      return;
    }
    try {
      if (text?.precheck) {
        setStatus({ state: "working", msg: "Checking your wallet…" });
        const problem = await text.precheck(publicKey.toBase58());
        if (problem) return setStatus({ state: "error", msg: problem });
      }
      setStatus({ state: "working", msg: text?.building ?? "Building the swap…" });
      const j = await getJson<{ transaction: string; message?: string; lastValidBlockHeight?: number | null }>(actionUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account: publicKey.toBase58() }),
      });
      const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(j.transaction), (c) => c.charCodeAt(0)));
      setStatus({ state: "working", msg: "Approve it in your wallet…" });
      const sig = await sendTransaction(tx, connection);
      setStatus({ state: "working", msg: "Waiting for Solana to confirm…", sig });
      // Confirm against the transaction's own blockhash and its last valid height (from Jupiter), so an expired
      // transaction fails as soon as it expires. Without that height, the current block height + 150 is the upper bound.
      const lastValidBlockHeight = j.lastValidBlockHeight ?? (await connection.getBlockHeight("confirmed")) + 150;
      const conf = await connection.confirmTransaction({ signature: sig, blockhash: tx.message.recentBlockhash, lastValidBlockHeight }, "confirmed");
      if (conf.value.err) throw new Error(text?.failed ?? "The transaction failed on Solana (often slippage: the price moved). Nothing was bought; only the network fee was used.");
      setStatus({ state: "done", msg: j.message, sig });
    } catch (e) {
      setStatus({ state: "error", msg: walletError(e) });
    }
  }
  return { run, status, connected: !!publicKey, publicKey };
}
