import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "KarmaSplit: split a bill in USDC · SolBuddy",
  description: "Split a bill with friends. Whoever's wallet did best this week can chip in more. Everyone pays with Solana Pay.",
};

export default function SplitLayout({ children }: { children: React.ReactNode }) {
  return children;
}
