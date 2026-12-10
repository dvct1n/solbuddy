"use client";
// Remembers the tokens this browser checked, so the weekly Wrapped card can say "you avoided N risky tokens".
export type CheckLogEntry = { mint: string; symbol: string; verdict: string; score: number; at: number };
const KEY = "solbuddy:checks";

export function logCheck(e: Omit<CheckLogEntry, "at">) {
  try {
    const all: CheckLogEntry[] = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    all.push({ ...e, at: Date.now() });
    localStorage.setItem(KEY, JSON.stringify(all.slice(-200)));
  } catch {}
}

/** High-risk tokens checked in the last 7 days that the wallet does not hold. */
export function avoidedThisWeek(heldMints: Set<string>): CheckLogEntry[] {
  try {
    const all: CheckLogEntry[] = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    const since = Date.now() - 7 * 86_400_000;
    const seen = new Set<string>();
    return all.filter((c) => {
      if (c.at < since || c.verdict !== "high-risk" || heldMints.has(c.mint) || seen.has(c.mint)) return false;
      seen.add(c.mint);
      return true;
    });
  } catch {
    return [];
  }
}
