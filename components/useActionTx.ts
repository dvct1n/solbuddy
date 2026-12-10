"use client";
import { useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { VersionedTransaction } from "@solana/web3.js";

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
      const res = await fetch(actionUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ account: publicKey.toBase58() }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.message || "Could not build the transaction");
      const tx = VersionedTransaction.deserialize(Uint8Array.from(atob(j.transaction), (c) => c.charCodeAt(0)));
      setStatus({ state: "working", msg: "Approve it in your wallet…" });
      const sig = await sendTransaction(tx, connection);
      setStatus({ state: "working", msg: "Waiting for Solana to confirm…", sig });
      await connection.confirmTransaction(sig, "confirmed");
      setStatus({ state: "done", msg: j.message, sig });
    } catch (e: any) {
      setStatus({ state: "error", msg: e?.message ?? String(e) });
    }
  }
  return { run, status, connected: !!publicKey, publicKey };
}
