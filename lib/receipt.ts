import "server-only";
// Writes a short memo on Solana mainnet, signed by a dedicated low-balance wallet (RECEIPT_SIGNER_KEY).
// The memo carries the sha256 of a batch of calls, so the calls can't be edited after the outcome is known.
import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { Connection } from "@solana/web3.js";
import { rpc } from "./solana";

/** "devnet" (default, free) or "mainnet". Each receipt records its cluster so Solscan links stay correct. */
export const receiptCluster = (): "mainnet" | "devnet" => (process.env.RECEIPT_CLUSTER === "mainnet" ? "mainnet" : "devnet");

const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

function signer(): Keypair | null {
  const raw = process.env.RECEIPT_SIGNER_KEY?.trim();
  if (!raw) return null;
  // Accepts the JSON array format (solana-keygen) or a base58 string (Phantom / Solflare export).
  const bytes = raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw);
  return Keypair.fromSecretKey(bytes);
}

export const hasReceiptSigner = () => Boolean(process.env.RECEIPT_SIGNER_KEY?.trim());

export async function writeMemo(text: string): Promise<{ signature: string; signer: string; cluster: "mainnet" | "devnet" } | null> {
  const kp = signer();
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
