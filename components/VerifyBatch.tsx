"use client";
import { useState } from "react";

// Recomputes a batch's sha256 in the browser from the published text, so anyone can check it against the memo on Solana.
export default function VerifyBatch({ id, hash }: { id: string; hash: string }) {
  const [state, setState] = useState<"idle" | "busy" | "ok" | "bad">("idle");
  async function verify() {
    setState("busy");
    try {
      const text = await (await fetch(`/api/calls?batch=${id}&format=text`)).text();
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
      setState(hex === hash ? "ok" : "bad");
    } catch {
      setState("bad");
    }
  }
  return (
    <button type="button" className="chip" onClick={verify} disabled={state === "busy"}>
      {state === "ok" ? "✓ Hash matches" : state === "bad" ? "✗ Mismatch" : state === "busy" ? "Checking…" : "Verify hash"}
    </button>
  );
}
