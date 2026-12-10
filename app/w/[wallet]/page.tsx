import type { Metadata } from "next";
import Link from "next/link";
import { APP_URL } from "@/lib/constants";
import { isValidPubkey } from "@/lib/solana";

type Props = { params: Promise<{ wallet: string }> };

function cardUrl(wallet: string) {
  return `${APP_URL}/api/card?wallet=${encodeURIComponent(wallet)}`;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { wallet } = await params;
  const title = "My SolBuddy week";
  if (!isValidPubkey(wallet)) return { title };
  return {
    title,
    description: "Wallet health grade, weekly change and high-risk tokens held, from live data. Data provided by CoinGecko.",
    openGraph: { title, images: [{ url: cardUrl(wallet), width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, images: [cardUrl(wallet)] },
  };
}

export default async function WrappedShare({ params }: Props) {
  const { wallet } = await params;
  if (!isValidPubkey(wallet)) return <p className="error">That is not a Solana wallet address.</p>;
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Weekly Wrapped</span>
        <h1>My SolBuddy week</h1>
        <p>A weekly health check for a Solana wallet, made with live CoinGecko data.</p>
      </section>
      <img className="wrapped" src={cardUrl(wallet)} alt="Wallet health card" />
      <p>
        <Link className="button" href={`/wallet?address=${wallet}`}>See the full report</Link>{" "}
        <Link className="button secondary" href="/">Check a token</Link>
      </p>
    </>
  );
}
