import KickRun from "@/components/KickRun";
import type { Metadata } from "next";
import "./globals.css";
import Providers from "@/components/Providers";
import Nav from "@/components/Nav";
import Snowfall from "@/components/Snowfall";

export const metadata: Metadata = {
  title: "SolBuddy · your Solana wallet companion",
  description: "Check a token before you buy, save with a piggy bank, and get a weekly wallet digest. Powered by CoinGecko data.",
  icons: { icon: "/icon.svg" },
};

export const viewport = { themeColor: "#060a16", width: "device-width", initialScale: 1, viewportFit: "cover" as const };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Figtree:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
        />
      </head>
      <body>
        <div className="ambient" aria-hidden="true"><span /><span /><span /></div>
        <Snowfall />
        <KickRun />
        <Providers>
          <Nav />
          <main>{children}</main>
          <footer>
            SolBuddy is not financial advice. Market and onchain data provided by{" "}
            <a href="https://www.coingecko.com/en/api">CoinGecko</a>. Swaps routed by Jupiter.
          </footer>
        </Providers>
      </body>
    </html>
  );
}
