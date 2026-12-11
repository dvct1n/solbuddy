"use client";
import { useEffect } from "react";
import Link from "next/link";

/** Shown instead of a blank page if anything on a page fails while rendering. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("page error", error.digest ?? error.message);
  }, [error]);
  return (
    <section className="hero err-page">
      <span className="eyebrow">Something went wrong</span>
      <h1>This page hit a snag.</h1>
      <p>It is usually a slow answer from one of our data sources. Trying again almost always works.</p>
      <p className="row">
        <button onClick={reset}>Try again</button>
        <Link href="/" className="button secondary">Back to the token check</Link>
      </p>
    </section>
  );
}
