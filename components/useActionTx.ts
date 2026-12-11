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

  async function run(actionUrl: string) {
    if (!publicKey) {
      setStatus({ state: "error", msg: "Connect your wallet first (button at the top right)." });
      return;
    }
    try {
      setStatus({ state: "working", msg: "Building the swap…" });
      const j = await getJson<{ transaction: string; message?: string }>(actionUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account: publicKey.toBase58() }),
      });
      const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(j.transaction), (c) => c.charCodeAt(0)));
      setStatus({ state: "working", msg: "Approve it in your wallet…" });
      const sig = await sendTransaction(tx, connection);
      setStatus({ state: "working", msg: "Waiting for Solana to confirm…", sig });
      // Confirm against the transaction's own blockhash, so an expired transaction fails clearly instead of hanging.
      const { lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const conf = await connection.confirmTransaction({ signature: sig, blockhash: tx.message.recentBlockhash, lastValidBlockHeight }, "confirmed");
      if (conf.value.err) throw new Error("The transaction failed on Solana (often slippage: the price moved). Nothing was bought; only the network fee was used.");
      setStatus({ state: "done", msg: j.message, sig });
    } catch (e) {
      setStatus({ state: "error", msg: walletError(e) });
    }
  }
  return { run, status, connected: !!publicKey, publicKey };
}
