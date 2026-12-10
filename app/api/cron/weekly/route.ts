import { NextRequest, NextResponse } from "next/server";
import { allSubscriptions } from "@/lib/store";
import { buildDigest } from "@/lib/digest";
import { digestMessage, sendTelegram } from "@/lib/telegram";

export const maxDuration = 300;

// Called by Vercel Cron every Monday (see vercel.json). Sends each subscriber their digest.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const subs = await allSubscriptions();
  let sent = 0;
  const failed: string[] = [];
  for (const [chatId, sub] of subs) {
    try {
      const m = digestMessage(await buildDigest(sub.wallet, sub.piggy));
      await sendTelegram(chatId, m.html, m.buttons);
      sent++;
    } catch {
      failed.push(chatId);
    }
  }
  return NextResponse.json({ subscribers: subs.length, sent, failed: failed.length });
}
