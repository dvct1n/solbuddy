import { NextRequest, NextResponse } from "next/server";
import { buildDigest } from "@/lib/digest";
import { isValidPubkey } from "@/lib/solana";

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get("wallet")?.trim() ?? "";
  if (!isValidPubkey(wallet)) return NextResponse.json({ error: "Invalid Solana wallet address" }, { status: 400 });
  const p = req.nextUrl.searchParams;
  const piggy =
    p.get("pmint") && p.get("ptarget")
      ? {
          mint: p.get("pmint")!,
          symbol: p.get("psymbol") ?? "",
          name: p.get("pname") ?? "My goal",
          targetUsd: Number(p.get("ptarget")),
          weeklyUsd: Number(p.get("pweekly") ?? 0),
        }
      : null;
  try {
    return NextResponse.json(await buildDigest(wallet, piggy));
  } catch (e: any) {
    return NextResponse.json({ error: String(e?.message ?? e) }, { status: 502 });
  }
}
