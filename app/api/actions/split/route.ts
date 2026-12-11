import { NextRequest } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { actionError, actionJson, optionsResponse, type ActionGetResponse } from "@/lib/actions";
import { SplitError, buildPayTx, getPaid, getSplit, underLimit } from "@/lib/split";
import { vnd } from "@/lib/split-core";
import { APP_URL } from "@/lib/constants";

export const OPTIONS = optionsResponse;

async function load(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id") ?? "";
  const i = Number(req.nextUrl.searchParams.get("p"));
  const split = await getSplit(id).catch(() => null);
  if (!split) return { error: "No bill with this link." } as const;
  if (!Number.isInteger(i) || i < 0 || i >= split.people.length) return { error: "No such person on this bill." } as const;
  if (i === split.payer) return { error: `${split.people[i].name} paid the bill, so there is nothing to send.` } as const;
  return { split, i } as const;
}

/** A KarmaSplit share as a Solana Action (Blink): "Pay your share". */
export async function GET(req: NextRequest) {
  const r = await load(req);
  if ("error" in r) return actionError(r.error!);
  const { split, i } = r;
  const p = split.people[i];
  const payee = split.people[split.payer];
  const paid = (await getPaid(split.id).catch(() => ({}) as Record<number, unknown>))[i];
  const body: ActionGetResponse = {
    type: "action",
    icon: `${APP_URL}/icon.svg`,
    title: `${split.title}: ${p.name}'s share`,
    description: `${vnd(p.shareVnd)} (${p.sharePct.toFixed(1)}% of ${vnd(split.billVnd)}) = $${p.usdc.toFixed(2)} USDC to ${payee.name}. Rate from CoinGecko: 1 USDC = ${vnd(split.vndPerUsdc)}.`,
    label: `Pay $${p.usdc.toFixed(2)} USDC`,
    ...(paid ? { disabled: true, error: { message: "This share is already paid." } } : {}),
    links: { actions: [{ type: "transaction", label: `Pay $${p.usdc.toFixed(2)} USDC`, href: `/api/actions/split?id=${split.id}&p=${i}` }] },
  };
  return actionJson(body);
}

export async function POST(req: NextRequest) {
  const r = await load(req);
  if ("error" in r) return actionError(r.error!);
  let account: string;
  try {
    account = new PublicKey(((await req.json()) as { account: string }).account).toBase58();
  } catch {
    return actionError("Invalid 'account' in request body");
  }
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  if (!(await underLimit("pay", ip, 60))) return actionError("Too many payment requests from your connection this hour. Please wait a bit.", 429);
  try {
    const paid = (await getPaid(r.split.id))[r.i];
    if (paid) return actionError("This share is already paid.", 409);
    const { transaction, lastValidBlockHeight } = await buildPayTx(r.split, r.i, account);
    const p = r.split.people[r.i];
    return actionJson({ type: "transaction", transaction, lastValidBlockHeight, message: `Sent $${p.usdc.toFixed(2)} USDC to ${r.split.people[r.split.payer].name}. Thanks, ${p.name}!` });
  } catch (e) {
    if (e instanceof SplitError) return actionError(e.message, e.status);
    console.error("split pay failed", e instanceof Error ? e.message : e);
    return actionError("Could not build the payment. Please try again.", 502);
  }
}
