"use client";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import Icon, { type IconName } from "./Icon";
import ThemeToggle from "./ThemeToggle";

const WalletMultiButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false },
);

const LINKS: { href: string; label: string; short: string; icon: IconName; badge?: "HOT" | "NEW"; desktopOnly?: boolean }[] = [
  { href: "/", label: "Check a token", short: "Check", icon: "shield" },
  { href: "/wallet", label: "My week", short: "My week", icon: "chart" },
  { href: "/piggy", label: "Piggy bank", short: "Piggy", icon: "piggy" },
  { href: "/replay", label: "Rug Replay", short: "Replay", icon: "rewind", desktopOnly: true },
  { href: "/calls", label: "Track record", short: "Record", icon: "ok" },
  { href: "/play", label: "Beat the Bot", short: "Play", icon: "target" },
  { href: "/split", label: "Split bill", short: "Split", icon: "receipt", badge: "NEW" },
];

const isOn = (path: string, href: string) => path === href || (href !== "/" && path.startsWith(`${href}/`));

export default function Nav() {
  const path = usePathname();
  return (
    <>
      <header className="nav">
        <Link href="/" className="brand" aria-label="SolBuddy home">
          <img src="/icon.svg" alt="" width={28} height={28} /> SolBuddy
        </Link>
        <nav aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={`navlink${isOn(path, l.href) ? " active" : ""}`} aria-current={isOn(path, l.href) ? "page" : undefined}>
              <Icon name={l.icon} size={18} /> <span className="nl-full">{l.label}</span><span className="nl-short">{l.short}</span>
              {l.badge && <span className={`badge badge-${l.badge.toLowerCase()}`}>{l.badge}</span>}
            </Link>
          ))}
        </nav>
        <div className="nav-actions">
          <ThemeToggle />
          <WalletMultiButton />
        </div>
      </header>
      <nav className="tabbar" aria-label="Main">
        {LINKS.filter((l) => !l.desktopOnly).map((l) => (
          <Link key={l.href} href={l.href} className={isOn(path, l.href) ? "active" : ""} aria-current={isOn(path, l.href) ? "page" : undefined}>
            <Icon name={l.icon} size={22} />
            {l.short}
          </Link>
        ))}
      </nav>
    </>
  );
}
