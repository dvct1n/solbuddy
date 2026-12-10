import type { Metadata } from "next";
import Link from "next/link";
import SafetyCard from "@/components/SafetyCard";
import ShareRow from "@/components/ShareRow";
import { checkToken } from "@/lib/safety";
import { APP_URL, blinkUrl, isLikelyMint } from "@/lib/constants";

export const revalidate = 300;

type Props = { params: Promise<{ mint: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { mint } = await params;
  // Validate before any CoinGecko call: the path segment is user input.
  if (!isLikelyMint(mint)) return { title: "SolBuddy token check" };
  try {
    const r = await checkToken(mint);
    const title = `${r.symbol}: SolBuddy safety score ${r.score}/100`;
    return {
      title,
      description: `${r.headline} Data provided by CoinGecko.`,
      openGraph: { title, description: r.headline, url: `${APP_URL}/t/${mint}` },
      twitter: { card: "summary_large_image", title, description: r.headline },
    };
  } catch {
    return { title: "SolBuddy token check" };
  }
}

export default async function TokenSharePage({ params }: Props) {
  const { mint } = await params;
  if (!isLikelyMint(mint)) return <p className="error">That is not a Solana token address.</p>;
  let r;
  try {
    r = await checkToken(mint);
  } catch (e: any) {
    return <p className="error">Could not check this token right now{e?.status === 404 ? ": CoinGecko has no data for it" : ""}. Try again in a minute.</p>;
  }
  const tweet = `Asked SolBuddy about $${r.symbol}: ${r.score}/100 (${r.verdict.replace("-", " ")}). ${r.headline}`;
  return (
    <>
      <section className="hero">
        <span className="eyebrow">Ask SolBuddy</span>
        <h1>Is {r.symbol} safe to buy?</h1>
        <p>Someone shared this token with you. Here is what live CoinGecko data says before you buy.</p>
      </section>
      <SafetyCard r={r} />
      <section className="card">
        {r.verdict !== "high-risk" ? (
          <p>
            <Link className="button" href={`/?token=${mint}`}>Buy {r.symbol} in SolBuddy</Link>{" "}
            <a className="button secondary" href={blinkUrl(`/api/actions/swap?mint=${mint}`)} target="_blank" rel="noreferrer">Open as Blink</a>
          </p>
        ) : (
          <p className="error" role="alert">SolBuddy blocks buying high-risk tokens.</p>
        )}
        <ShareRow url={`${APP_URL}/t/${mint}`} text={tweet} />
        <p className="muted small">
          Reply to any shill tweet with this link. On X, wallets with Blinks enabled show the safety score and a buy button right inside the tweet.
        </p>
      </section>
    </>
  );
}
