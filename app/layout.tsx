import KickRun from "@/components/KickRun";
import type { Metadata } from "next";
import "./globals.css";
import Providers from "@/components/Providers";
import Nav from "@/components/Nav";
import Snowfall from "@/components/Snowfall";
import { BackgroundCritters } from "@/components/Critters";

export const metadata: Metadata = {
  title: "SolBuddy · your Solana wallet companion",
  description: "Check a token before you buy, save with a piggy bank, and get a weekly wallet digest. Powered by CoinGecko data.",
  icons: { icon: "/icon.svg" },
};

export const viewport = { themeColor: "#060a16", width: "device-width", initialScale: 1, viewportFit: "cover" as const };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        {/* Apply the saved theme before first paint so the page never flashes the wrong mode. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("solbuddy:theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t;var m=document.querySelector('meta[name="theme-color"]');if(m&&t==="light")m.setAttribute("content","#eef3fa")}}catch(e){}`,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Figtree:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
        />
      </head>
      <body>
        <div className="ambient" aria-hidden="true"><span /><span /><span /><BackgroundCritters /></div>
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
