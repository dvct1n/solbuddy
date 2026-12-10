import type { Metadata } from "next";
import Link from "next/link";
import { APP_URL } from "@/lib/constants";

type Props = { params: Promise<{ wallet: string }>; searchParams: Promise<{ avoided?: string }> };

function cardUrl(wallet: string, avoided?: string) {
  return `${APP_URL}/api/card?wallet=${wallet}&avoided=${Number(avoided ?? 0) || 0}`;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { wallet } = await params;
  const { avoided } = await searchParams;
  const title = "My SolBuddy week";
  return {
    title,
    description: "Wallet health grade, weekly change and risky tokens avoided. Data provided by CoinGecko.",
    openGraph: { title, images: [{ url: cardUrl(wallet, avoided), width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, images: [cardUrl(wallet, avoided)] },
  };
}

export default async function WrappedShare({ params, searchParams }: Props) {
  const { wallet } = await params;
  const { avoided } = await searchParams;
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Weekly Wrapped</span>
        <h1>My SolBuddy week</h1>
        <p>A weekly health check for a Solana wallet, made with live CoinGecko data.</p>
      </section>
      <img className="wrapped" src={cardUrl(wallet, avoided)} alt="Wallet health card" />
      <p>
        <Link className="button" href={`/wallet?address=${wallet}`}>See the full report</Link>{" "}
        <Link className="button secondary" href="/">Check a token</Link>
      </p>
    </>
  );
}
