"use client";
import { useState } from "react";

type Receipt = { signature: string; cluster?: "mainnet" | "devnet" } | null;

const RPC = {
  devnet: "https://api.devnet.solana.com",
  mainnet: process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
};

/** Read the memo text of a receipt transaction straight from a Solana RPC node (not from SolBuddy's server). */
async function memoOnChain(r: NonNullable<Receipt>): Promise<string | null> {
  const res = await fetch(RPC[r.cluster ?? "mainnet"], {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "getTransaction",
      params: [r.signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }],
    }),
  });
  const logs: string[] = (await res.json())?.result?.meta?.logMessages ?? [];
  for (const l of logs) {
    const m = l.match(/Memo \(len \d+\): "(.*)"$/);
    if (m) return m[1];
  }
  return null;
}

/**
 * Recomputes a batch's sha256 in the browser from the published text and compares it with the hash in the memo on
 * Solana, read directly from a Solana RPC node. Shows both hashes so anyone can check them by eye too.
 */
export default function VerifyBatch({ id, receipt }: { id: string; receipt: Receipt }) {
  const [state, setState] = useState<"idle" | "busy" | "ok" | "bad" | "error">("idle");
  const [detail, setDetail] = useState<{ ours: string; chain: string | null } | null>(null);
  if (!receipt) return <span className="muted">not on-chain</span>;
  async function verify() {
    setState("busy");
    try {
      const [text, memo] = await Promise.all([
        fetch(`/api/calls?batch=${id}&format=text`).then((r) => r.text()),
        memoOnChain(receipt!),
      ]);
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const ours = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const chain = memo && memo.includes(`calls ${id}Z `) ? memo.match(/sha256=([0-9a-f]{64})/)?.[1] ?? null : null;
      setDetail({ ours, chain });
      setState(chain && chain === ours ? "ok" : "bad");
    } catch {
      setState("error");
    }
  }
  return (
    <span className="verify">
      <button type="button" className="chip" onClick={verify} disabled={state === "busy"}>
        {state === "ok" ? "✓ Matches Solana" : state === "bad" ? "✗ Does not match" : state === "error" ? "Couldn't reach Solana, retry" : state === "busy" ? "Checking…" : <>Verify<span className="hide-sm"> on Solana</span></>}
      </button>
      {detail && (
        <small className="verify-out">
          Recomputed: <code>{detail.ours}</code>
          <br />
          On Solana: <code>{detail.chain ?? "no matching memo found"}</code>
        </small>
      )}
    </span>
  );
}
