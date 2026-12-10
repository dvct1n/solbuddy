import { NextRequest, NextResponse } from "next/server";
import { getBatch, getModelText, getPublicRecord } from "@/lib/calls";
import { canonicalBatch } from "@/lib/calls-core";
import { receiptAddress, receiptCluster } from "@/lib/receipt";

export const dynamic = "force-dynamic";

// Public track record. ?batch=<id> returns one batch; add &format=text for the exact bytes that were hashed.
export async function GET(req: NextRequest) {
  // ?wallet=1: the public address of the receipt wallet (created on first use), so it can be funded.
  if (req.nextUrl.searchParams.get("wallet") === "1") {
    return NextResponse.json({ address: await receiptAddress(), cluster: receiptCluster() });
  }
  // ?model=<sha256>: the exact text of a committed model version, so its hash can be checked against the memo.
  const model = req.nextUrl.searchParams.get("model");
  if (model) {
    if (!/^[0-9a-f]{64}$/.test(model)) return NextResponse.json({ error: "bad model hash" }, { status: 400 });
    const text = await getModelText(model);
    return text ? new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } }) : NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const id = req.nextUrl.searchParams.get("batch");
  if (id) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(id)) return NextResponse.json({ error: "bad batch id" }, { status: 400 });
    const b = await getBatch(id);
    if (!b) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (req.nextUrl.searchParams.get("format") === "text") {
      return new Response(canonicalBatch(b.id, b.calls, b.v ?? 1), { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    return NextResponse.json(b);
  }
  return NextResponse.json(await getPublicRecord(), { headers: { "cache-control": "public, s-maxage=120" } });
}
