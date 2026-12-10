"use client";
import { useEffect } from "react";

// Visitors nudge the hourly Proof-of-Call run (the server decides whether one is due). At most once per 10 minutes per
// browser; nothing is sent about the visitor.
export default function KickRun() {
  useEffect(() => {
    try {
      const last = Number(localStorage.getItem("solbuddy:kick")) || 0;
      if (Date.now() - last < 10 * 60 * 1000) return;
      localStorage.setItem("solbuddy:kick", String(Date.now()));
    } catch {}
    fetch("/api/calls/kick", { method: "POST", keepalive: true }).catch(() => {});
  }, []);
  return null;
}
