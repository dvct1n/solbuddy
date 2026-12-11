"use client";

/**
 * fetch + JSON for our own API, with plain-English failures: a timeout, no network, or a non-JSON page (e.g. a
 * platform error page) all become a message a newcomer understands instead of "Unexpected token <".
 */
export async function getJson<T>(url: string, init?: RequestInit, timeoutMs = 30_000): Promise<T> {
  // Own controller (no AbortSignal.any / timeout: older phones lack them): aborts on the caller's signal or the timer.
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  const outer = init?.signal;
  if (outer) outer.aborted ? ctl.abort() : outer.addEventListener("abort", () => ctl.abort(), { once: true });
  const slow = "This is taking too long. Your connection or our data source may be slow. Please try again.";
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: ctl.signal });
  } catch {
    clearTimeout(timer);
    if (timedOut) throw new Error(slow);
    if (outer?.aborted) throw new DOMException("Replaced by a newer request", "AbortError");
    throw new Error("Can't reach SolBuddy. Check your internet connection and try again.");
  }
  // The timer keeps running while the body downloads: a body that stalls must still end in a message, not a spinner.
  let j: any = null;
  try {
    // Race the body against the abort signal too: not every network stack stops a half-read body when aborted.
    const aborted = new Promise<never>((_, reject) => {
      if (ctl.signal.aborted) reject(new Error("aborted"));
      ctl.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
    aborted.catch(() => {}); // an abort after the body arrived must not surface as an unhandled rejection
    j = await Promise.race([res.json(), aborted]);
  } catch {
    if (timedOut) throw new Error(slow);
    if (outer?.aborted) throw new DOMException("Replaced by a newer request", "AbortError");
    throw new Error(res.status === 429 ? "Lots of people are using SolBuddy right now. Please try again in a minute." : "SolBuddy hit a temporary problem. Please try again.");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(j?.error || j?.message || "Something went wrong. Please try again.");
  return j as T;
}

/** Wallet and Solana errors in plain words. */
export function walletError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (/reject|denied|declined|cancel/i.test(msg)) return "You cancelled in your wallet. Nothing was sent.";
  if (/insufficient|not enough|0x1\b|debit an account/i.test(msg)) return "Your wallet doesn't have enough SOL for this, including network fees.";
  if (/block ?height exceeded|expired|blockhash not found/i.test(msg)) return "Solana didn't confirm in time, so nothing happened. Please try again.";
  if (/not connected|no wallet|publicKey/i.test(msg)) return "Connect your wallet first (button at the top right).";
  if (/simulat/i.test(msg)) return "Your wallet says this transaction would fail. Check your SOL balance and try a smaller amount.";
  return msg || "Something went wrong in your wallet. Please try again.";
}
