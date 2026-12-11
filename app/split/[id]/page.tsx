import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import Icon from "@/components/Icon";
import Attribution from "@/components/Attribution";
import SplitBoard from "@/components/SplitBoard";
import { getPaid, getSplit, solanaPayUrl } from "@/lib/split";
import { karmaLabel, vnd } from "@/lib/split-core";
import { APP_URL } from "@/lib/constants";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ p?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const split = await getSplit((await params).id).catch(() => null);
  if (!split) return { title: "Bill not found · SolBuddy" };
  const t = `${split.title}: ${vnd(split.billVnd)} split ${split.people.length} ways`;
  return { title: `${t} · SolBuddy KarmaSplit`, description: "Pay your share in USDC with Solana Pay.", openGraph: { title: t } };
}

export default async function SplitBill({ params, searchParams }: Props) {
  const { id } = await params;
  const split = await getSplit(id).catch(() => null);
  if (!split) notFound();
  const focus = Number((await searchParams).p);
  const paid = await getPaid(split.id).catch(() => ({}));
  const payee = split.people[split.payer];
  const pay = await Promise.all(
    split.people.map(async (_, i) => {
      if (i === split.payer) return null;
      const url = solanaPayUrl(split, i);
      // The QR holds only the payment request (address, amount, token, reference): no text from the page.
      const qr = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#0b0d13", light: "#ffffff" } });
      return { url, qr };
    }),
  );
  return (
    <>
      <section className="hero">
        <span className="eyebrow"><Icon name="receipt" size={16} /> KarmaSplit</span>
        <h1>{split.title}</h1>
        <p>
          {vnd(split.billVnd)} split {split.people.length} ways ({karmaLabel(split.karma).toLowerCase()}). {payee.name} paid, so everyone else sends their
          share to {payee.name} in USDC.
        </p>
      </section>
      <SplitBoard split={split} pay={pay} initialPaid={paid} focus={Number.isInteger(focus) ? focus : null} appUrl={APP_URL} />
      <section className="card">
        <p className="muted small">
          Amounts were fixed when this bill was made, at 1 USDC = {vnd(split.vndPerUsdc)} (CoinGecko). "This week" is each wallet's 7-day change in
          percent. Solana wallets are public by design, but SolBuddy only shows that percentage, never balances. Payments are found on Solana by a
          one-time reference key in each link, so nobody has to mark anything as paid.
        </p>
        <p className="muted small"><a href="/split">Split another bill</a></p>
        <Attribution at={split.rateAt} />
      </section>
    </>
  );
}
