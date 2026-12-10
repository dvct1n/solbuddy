import type { Metadata } from "next";
import "./globals.css";
import Providers from "@/components/Providers";
import Nav from "@/components/Nav";

export const metadata: Metadata = {
  title: "SolBuddy · your Solana wallet companion",
  description: "Check a token before you buy, save with a piggy bank, and get a weekly wallet digest. Powered by CoinGecko data.",
  icons: { icon: "/icon.svg" },
};

export const viewport = { themeColor: "#05060b", width: "device-width", initialScale: 1, viewportFit: "cover" as const };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="ambient" aria-hidden="true"><span /><span /><span /></div>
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
