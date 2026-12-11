import "server-only";
// KarmaSplit on the server: freezes a bill (rate + shares), builds each person's USDC payment, and finds payments on
// Solana by their Solana Pay reference key.
import { randomBytes } from "node:crypto";
import bs58 from "bs58";
import {
  ComputeBudgetProgram,
  Keypair,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { getUsdcVndRate } from "./coingecko";
import { WEEK_MIN_COVERAGE, walletWeekPct } from "./digest";
import { isValidPubkey, rpc } from "./solana";
import { getValue, hget, hgetall, hset, hsetnx, incrWithTtl, setEx, tryLock } from "./store";
import { USDC_MINT } from "./constants";
import {
  MAX_BILL_VND,
  MAX_PEOPLE,
  MAX_TITLE,
  MIN_BILL_VND,
  MIN_PEOPLE,
  VND_RATE_MAX,
  VND_RATE_MIN,
  cleanName,
  splitBill,
  usdcBaseUnits,
  vndToUsdc,
  type Paid,
  type Split,
} from "./split-core";

export class SplitError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

const KEY = (id: string) => `solbuddy:split:${id}`;
const WEEK_KEY = (w: string) => `solbuddy:split:week:${w}`;
const ID_RE = /^[1-9A-HJ-NP-Za-km-z]{8,16}$/;
export const isSplitId = (id: string) => ID_RE.test(id);

/** Simple per-IP hourly limits, so nobody can use the app to hammer CoinGecko or Solana RPC. */
export async function underLimit(kind: string, ip: string | null, perHour: number): Promise<boolean> {
  const hour = Math.floor(Date.now() / 3_600_000);
  const n = await incrWithTtl(`solbuddy:rl:split:${kind}:${ip ?? "unknown"}:${hour}`, 3700).catch(() => 0);
  return n <= perHour;
}

/** `reason` says why a wallet's week is not usable: it couldn't be read in full, or too little of it has a price 7 days ago. */
export type WeekResult = { wallet: string; pct: number | null; ok: boolean; reason?: "read" | "coverage" };

/**
 * One wallet's 7-day change (percent only). Only complete answers are kept (15 minutes), so preview then create costs
 * one read and a half-read wallet is never served from the cache.
 */
export async function weekPct(wallet: string): Promise<WeekResult> {
  const cached = await getValue(WEEK_KEY(wallet)).catch(() => null);
  if (cached) {
    const c = JSON.parse(cached) as { pct: number | null };
    return { wallet, pct: c.pct, ok: true };
  }
  try {
    const r = await walletWeekPct(wallet);
    if (r.partial) return { wallet, pct: r.pct, ok: false, reason: "read" };
    if (r.coverage < WEEK_MIN_COVERAGE) return { wallet, pct: r.pct, ok: false, reason: "coverage" };
    await setEx(WEEK_KEY(wallet), JSON.stringify({ pct: r.pct }), 900).catch(() => {});
    return { wallet, pct: r.pct, ok: true };
  } catch (e) {
    console.error("split week failed", e instanceof Error ? e.message : e);
    return { wallet, pct: null, ok: false, reason: "read" };
  }
}

export function parseWallets(input: unknown): string[] {
  if (!Array.isArray(input)) throw new SplitError("Send a list of wallet addresses.");
  const wallets = input.map((w) => String(w ?? "").trim());
  if (wallets.length < MIN_PEOPLE || wallets.length > MAX_PEOPLE) throw new SplitError(`Add ${MIN_PEOPLE} to ${MAX_PEOPLE} people.`);
  wallets.forEach((w, i) => {
    if (!isValidPubkey(w) || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w)) throw new SplitError(`Person ${i + 1}: that isn't a Solana wallet address.`);
  });
  if (new Set(wallets).size !== wallets.length) throw new SplitError("Each person needs a different wallet.");
  return wallets;
}

export type CreateInput = { title?: unknown; billVnd?: unknown; karma?: unknown; payer?: unknown; people?: unknown };

const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

/**
 * Every address must be a wallet that can sign: not a token account, a mint or a program. USDC sent to a token
 * account's own token account could never be moved again. Wallets that hold nothing yet, and multisig vaults (owned
 * by the System Program), are fine.
 */
export async function assertWallets(wallets: string[], names?: string[]) {
  const infos = await rpc().getMultipleAccountsInfo(wallets.map((w) => new PublicKey(w)));
  infos.forEach((info, i) => {
    if (!info) return;
    const owner = info.owner.toBase58();
    if (info.executable || owner === TOKEN_PROGRAM.toBase58() || owner === TOKEN_2022) {
      throw new SplitError(`${names?.[i] || `Person ${i + 1}`}: that address is a token account or a program, not a wallet. Use the wallet address from the wallet app.`);
    }
  });
}

export async function createSplit(input: CreateInput): Promise<Split> {
  const people = Array.isArray(input.people) ? (input.people as { name?: unknown; wallet?: unknown }[]) : [];
  const wallets = parseWallets(people.map((p) => p?.wallet));
  const billVnd = Math.round(Number(input.billVnd));
  if (!(billVnd >= MIN_BILL_VND && billVnd <= MAX_BILL_VND)) {
    throw new SplitError(`The bill must be between ${MIN_BILL_VND.toLocaleString("en-US")}₫ and ${MAX_BILL_VND.toLocaleString("en-US")}₫.`);
  }
  const karma = Math.round(Number(input.karma));
  if (!(karma >= 0 && karma <= 100)) throw new SplitError("Karma must be between 0 and 100.");
  const payer = input.payer;
  if (typeof payer !== "number" || !Number.isInteger(payer) || payer < 0 || payer >= wallets.length) throw new SplitError("Pick who paid the bill.");
  const names = wallets.map((_, i) => cleanName(people[i]?.name, `Friend ${i + 1}`));
  await assertWallets(wallets, names).catch((e) => {
    if (e instanceof SplitError) throw e;
    throw new SplitError("We couldn't check the wallets on Solana right now. Please try again.", 502);
  });

  const [rate, weeks] = await Promise.all([getUsdcVndRate(), Promise.all(wallets.map(weekPct))]);
  if (!(rate.vndPerUsdc >= VND_RATE_MIN && rate.vndPerUsdc <= VND_RATE_MAX)) {
    throw new SplitError("CoinGecko's VND rate looks wrong right now, so we won't price the bill with it. Please try again later.", 502);
  }
  // With karma on, a missing weekly change would quietly move money between friends: refuse instead.
  const failed = weeks.findIndex((w) => !w.ok);
  if (karma > 0 && failed >= 0) {
    throw new SplitError(
      weeks[failed].reason === "coverage"
        ? `Most of ${names[failed]}'s wallet has no price from 7 days ago (new tokens), so its week can't be measured. Set karma to 0 for an even split.`
        : `We couldn't read all of ${names[failed]}'s wallet right now. Try again, or set karma to 0 for an even split.`,
      weeks[failed].reason === "coverage" ? 400 : 502,
    );
  }
  const pcts = weeks.map((w) => w.pct);
  const { shareVnd, sharePct } = splitBill(billVnd, pcts, karma);
  const split: Split = {
    v: 1,
    id: bs58.encode(randomBytes(8)),
    title: cleanName(input.title, "Group bill", MAX_TITLE),
    createdAt: new Date().toISOString(),
    billVnd,
    vndPerUsdc: rate.vndPerUsdc,
    rateAt: rate.at,
    karma,
    payer,
    people: wallets.map((wallet, i) => ({
      name: names[i],
      wallet,
      pct7d: pcts[i],
      sharePct: Math.round(sharePct[i] * 10) / 10,
      shareVnd: shareVnd[i],
      usdc: i === payer ? 0 : vndToUsdc(shareVnd[i], rate.vndPerUsdc),
      reference: Keypair.generate().publicKey.toBase58(),
    })),
  };
  await hset(KEY(split.id), "data", JSON.stringify(split));
  return split;
}

export async function getSplit(id: string): Promise<Split | null> {
  if (!isSplitId(id)) return null;
  const v = await hget(KEY(id), "data");
  return v ? (JSON.parse(v) as Split) : null;
}

export async function getPaid(id: string): Promise<Record<number, Paid>> {
  const all = await hgetall(KEY(id));
  const out: Record<number, Paid> = {};
  for (const [k, v] of Object.entries(all)) if (k.startsWith("paid:")) out[Number(k.slice(5))] = JSON.parse(v);
  return out;
}

// ---- Payments ----

const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const USDC = new PublicKey(USDC_MINT);
const ata = (owner: PublicKey) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), USDC.toBuffer()], ATA_PROGRAM)[0];

/**
 * The person's USDC transfer to whoever paid the bill, with the bill's reference key attached (as Solana Pay does), so
 * the payment can be found on chain. Creates the payee's USDC account if they don't have one yet.
 */
export async function buildPayTx(split: Split, i: number, account: string): Promise<{ transaction: string; lastValidBlockHeight: number }> {
  const person = split.people[i];
  const payee = new PublicKey(split.people[split.payer].wallet);
  const from = new PublicKey(account);
  if (from.equals(payee)) throw new SplitError("This wallet is the one that paid the bill, so it has nothing to send.");
  const conn = rpc();
  const src = ata(from);
  const dst = ata(payee);
  const amount = usdcBaseUnits(person.usdc);
  // No balance checks here: anyone can call this with any address, and the answer must not tell them whether a wallet
  // holds enough. The page checks the connected wallet's own balance before asking for this, and wallets simulate the
  // transaction before signing.
  const dstInfo = await conn.getAccountInfo(dst);
  const data = Buffer.alloc(10);
  data[0] = 12; // TransferChecked
  data.writeBigUInt64LE(amount, 1);
  data[9] = 6; // USDC decimals
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: 60_000 }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
  ];
  if (!dstInfo) {
    ixs.push(
      new TransactionInstruction({
        programId: ATA_PROGRAM,
        data: Buffer.from([1]), // CreateIdempotent
        keys: [
          { pubkey: from, isSigner: true, isWritable: true },
          { pubkey: dst, isSigner: false, isWritable: true },
          { pubkey: payee, isSigner: false, isWritable: false },
          { pubkey: USDC, isSigner: false, isWritable: false },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
        ],
      }),
    );
  }
  ixs.push(
    new TransactionInstruction({
      programId: TOKEN_PROGRAM,
      data,
      keys: [
        { pubkey: src, isSigner: false, isWritable: true },
        { pubkey: USDC, isSigner: false, isWritable: false },
        { pubkey: dst, isSigner: false, isWritable: true },
        { pubkey: from, isSigner: true, isWritable: false },
        { pubkey: new PublicKey(person.reference), isSigner: false, isWritable: false },
      ],
    }),
  );
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const msg = new TransactionMessage({ payerKey: from, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message();
  const tx = new VersionedTransaction(msg);
  return { transaction: Buffer.from(tx.serialize()).toString("base64"), lastValidBlockHeight };
}

/** Sum of a wallet's USDC (base units) in a transaction's token balances. */
function usdcOf(balances: { owner?: string; mint: string; uiTokenAmount: { amount: string } }[] | null | undefined, owner: string): bigint {
  return (balances ?? []).filter((b) => b.owner === owner && b.mint === USDC_MINT).reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
}

/** Pages of 1,000 signatures read per check. 20 pages reach back past 20,000 junk transactions (0.1 SOL of fees). */
const SIG_PAGE = 1000;
const MAX_SIG_PAGES = 20;
/** Transactions opened per share per check. A cursor remembers where the last check stopped. */
const MAX_TX_PER_CHECK = 25;
/** Every signature that paid a share, app-wide: one transaction pays one share, never two (not even across bills). */
const SIG_CLAIMS = "solbuddy:split:sigs";

/** Successful transactions that carry the reference, oldest first (the reference is new, so the payment is early). */
async function referenceSignatures(reference: PublicKey): Promise<string[]> {
  const conn = rpc();
  const all: { signature: string; err: unknown }[] = [];
  let before: string | undefined;
  for (let page = 0; page < MAX_SIG_PAGES; page++) {
    const batch = await conn.getSignaturesForAddress(reference, { limit: SIG_PAGE, before }, "confirmed");
    all.push(...batch);
    if (batch.length < SIG_PAGE) break;
    before = batch[batch.length - 1].signature;
  }
  return all.filter((x) => !x.err).map((x) => x.signature).reverse();
}

/**
 * Looks for a successful transaction that carries the person's reference and moved their share to the payee.
 * Anyone can attach a public reference to their own transactions, so:
 * - a transaction that also carries another share's reference of this bill pays nothing (Solana Pay links carry one);
 * - a transaction that already paid some other share (on any bill) can't pay this one;
 * - every transaction is read in order, oldest first, however many junk ones come after the payment.
 */
async function findPayment(split: Split, i: number): Promise<Paid | null> {
  const conn = rpc();
  const person = split.people[i];
  const payee = split.people[split.payer].wallet;
  const otherRefs = new Set(split.people.filter((_, j) => j !== i).map((p) => p.reference));
  const sigs = await referenceSignatures(new PublicKey(person.reference));
  const cursorField = `scan:${i}`;
  const last = await hget(KEY(split.id), cursorField);
  const start = last ? sigs.indexOf(last) + 1 : 0;
  const claim = `${split.id}:${i}`;
  let examined: string | null = null;
  try {
    for (const sig of sigs.slice(start, start + MAX_TX_PER_CHECK)) {
      const tx = await conn.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      if (!tx) break; // not served yet: look at it again next time
      examined = sig;
      if (tx.meta?.err) continue;
      const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
      if (keys.some((k) => otherRefs.has(k))) continue;
      const got = usdcOf(tx.meta?.postTokenBalances as any, payee) - usdcOf(tx.meta?.preTokenBalances as any, payee);
      if (got < usdcBaseUnits(person.usdc)) continue;
      if (!(await hsetnx(SIG_CLAIMS, sig, claim)) && (await hget(SIG_CLAIMS, sig)) !== claim) continue;
      const signer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toBase58() ?? "";
      return { sig, from: signer, at: new Date((tx.blockTime ?? Math.floor(Date.now() / 1000)) * 1000).toISOString() };
    }
  } finally {
    if (examined) await hset(KEY(split.id), cursorField, examined).catch(() => {});
  }
  return null;
}

/**
 * Check Solana for shares not yet marked paid. One check per bill at a time (a short lock), so a page left open by
 * several friends doesn't multiply RPC calls. Returns every payment known so far.
 */
export async function refreshPayments(split: Split): Promise<Record<number, Paid>> {
  const paid = await getPaid(split.id);
  const open = split.people.map((_, i) => i).filter((i) => i !== split.payer && !paid[i]);
  if (!open.length) return paid;
  // The lock is left to expire: it doubles as an 8-second throttle between checks of the same bill.
  if (!(await tryLock(`solbuddy:split:check:${split.id}`, 8))) return paid;
  await Promise.all(
    open.map(async (i) => {
      try {
        const p = await findPayment(split, i);
        if (!p) return;
        await hsetnx(KEY(split.id), `paid:${i}`, JSON.stringify(p));
        paid[i] = p;
      } catch (e) {
        console.error("split payment check failed", e instanceof Error ? e.message : e);
      }
    }),
  );
  return paid;
}

export function solanaPayUrl(split: Split, i: number): string {
  const p = split.people[i];
  const q = new URLSearchParams({
    amount: p.usdc.toFixed(2),
    "spl-token": USDC_MINT,
    reference: p.reference,
    label: "SolBuddy KarmaSplit",
    message: `${split.title}: ${p.name}'s share`,
  });
  return `solana:${split.people[split.payer].wallet}?${q.toString().replace(/\+/g, "%20")}`;
}

