import "server-only";
// Writes a short memo on Solana mainnet, signed by a dedicated low-balance wallet (RECEIPT_SIGNER_KEY).
// The memo carries the sha256 of a batch of calls, so the calls can't be edited after the outcome is known.
import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { Connection } from "@solana/web3.js";
import { rpc } from "./solana";
import { hasPersistentStore, hget, hset } from "./store";

/** "devnet" (default, free) or "mainnet". Each receipt records its cluster so Solscan links stay correct. */
export const receiptCluster = (): "mainnet" | "devnet" => (process.env.RECEIPT_CLUSTER === "mainnet" ? "mainnet" : "devnet");

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

const SIGNER_KEY = "solbuddy:calls:signer";

/**
 * The receipt wallet. RECEIPT_SIGNER_KEY wins if set (JSON array or base58). Otherwise the app creates its own
 * dedicated keypair once and keeps it in the store, so nobody has to export a key from their personal wallet.
 * This wallet only ever signs memo transactions; fund it with a little SOL (free on devnet).
 */
async function signer(): Promise<Keypair | null> {
  const raw = process.env.RECEIPT_SIGNER_KEY?.trim();
  if (raw) return Keypair.fromSecretKey(raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
  if (!hasPersistentStore()) return null;
  const saved = await hget(SIGNER_KEY, "secret");
  if (saved) return Keypair.fromSecretKey(bs58.decode(saved));
  const kp = Keypair.generate();
  await hset(SIGNER_KEY, "secret", bs58.encode(kp.secretKey));
  // Re-read so two concurrent first runs end up with the same key.
  const winner = await hget(SIGNER_KEY, "secret");
  return Keypair.fromSecretKey(bs58.decode(winner!));
}

export async function receiptAddress(): Promise<string | null> {
  return (await signer().catch(() => null))?.publicKey.toBase58() ?? null;
}

export const hasReceiptSigner = () => Boolean(process.env.RECEIPT_SIGNER_KEY?.trim()) || hasPersistentStore();

export async function writeMemo(text: string): Promise<{ signature: string; signer: string; cluster: "mainnet" | "devnet" } | null> {
  const kp = await signer();
  if (!kp) return null;
  const cluster = receiptCluster();
  const conn = cluster === "devnet" ? new Connection("https://api.devnet.solana.com", "confirmed") : rpc();
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: kp.publicKey, blockhash, lastValidBlockHeight }).add(
    new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [{ pubkey: kp.publicKey, isSigner: true, isWritable: false }], data: Buffer.from(text, "utf8") }),
  );
  tx.sign(kp);
  const signature = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 3 });
  await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
  return { signature, signer: kp.publicKey.toBase58(), cluster };
}
