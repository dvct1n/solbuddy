import Link from "next/link";

export default function NotFound() {
  return (
    <section className="hero err-page">
      <span className="eyebrow">Page not found</span>
      <h1>There's nothing here.</h1>
      <p>The link may be old or mistyped.</p>
      <p className="row">
        <Link href="/" className="button">Check a token</Link>
        <Link href="/calls" className="button secondary">See the track record</Link>
      </p>
    </section>
  );
}
