"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

const WalletMultiButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false },
);

export default function Nav() {
  const path = usePathname();
  const link = (href: string, label: string) => (
    <Link href={href} className={path === href ? "active" : ""}>
      {label}
    </Link>
  );
  return (
    <header className="nav">
      <Link href="/" className="brand">
        <img src="/icon.svg" alt="" width={28} height={28} /> SolBuddy
      </Link>
      <nav>
        {link("/", "Check a token")}
        {link("/wallet", "My week")}
        {link("/piggy", "Piggy bank")}
        {link("/replay", "Rug Replay")}
      </nav>
      <WalletMultiButton />
    </header>
  );
}
