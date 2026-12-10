import { NextRequest, NextResponse } from "next/server";
import { sendTelegram, digestMessage, safetyMessage, esc } from "@/lib/telegram";
import { getSubscription, setSubscription, removeSubscription, hasPersistentStore } from "@/lib/store";
import { buildDigest } from "@/lib/digest";
import { checkToken, resolveMint } from "@/lib/safety";
import { isValidPubkey } from "@/lib/solana";
import { getTokenMarket } from "@/lib/coingecko";
import { MIN_WEEKLY_USD, MAX_WEEKLY_USD } from "@/lib/constants";

export const maxDuration = 60;

const HELP = [
  "<b>SolBuddy</b> helps you buy safer, save steadily and understand your Solana wallet.",
  "",
  "/wallet &lt;address&gt; – follow a wallet (read-only, no keys needed)",
  "/digest – get your wallet digest now (it also arrives every Monday)",
  "/check &lt;token or symbol&gt; – safety check before you buy",
  "/piggy &lt;symbol&gt; &lt;weekly $&gt; &lt;goal $&gt; [name] – set a savings goal",
  "/stop – stop weekly digests",
].join("\n");

export async function POST(req: NextRequest) {
  // Fail closed: without a configured secret anyone could forge updates for any chat.
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const update = await req.json().catch(() => null);
  const msg = update?.message;
  const text: string = msg?.text?.trim() ?? "";
  const chatId = msg?.chat?.id ? String(msg.chat.id) : null;
  if (!chatId || !text.startsWith("/")) return NextResponse.json({ ok: true });

  const [rawCmd, ...args] = text.split(/\s+/);
  const cmd = rawCmd.split("@")[0].toLowerCase();

  try {
    if (cmd === "/start" || cmd === "/wallet") {
      const wallet = args[0];
      if (wallet && isValidPubkey(wallet)) {
        const prev = await getSubscription(chatId);
        await setSubscription(chatId, { ...prev, wallet });
        await sendTelegram(
          chatId,
          `✅ Following <code>${esc(wallet)}</code>. You'll get a digest every Monday morning.` +
            (hasPersistentStore() ? "" : "\n<i>(Dev mode: subscriptions are not persisted.)</i>") +
            "\nBuilding your first digest now…",
        );
        const d = await buildDigest(wallet, prev?.piggy);
        const m = digestMessage(d);
        await sendTelegram(chatId, m.html, m.buttons);
      } else {
        await sendTelegram(chatId, HELP);
      }
    } else if (cmd === "/digest") {
      const sub = await getSubscription(chatId);
      if (!sub?.wallet) await sendTelegram(chatId, "First tell me your wallet: /wallet &lt;address&gt;");
      else {
        const m = digestMessage(await buildDigest(sub.wallet, sub.piggy));
        await sendTelegram(chatId, m.html, m.buttons);
      }
    } else if (cmd === "/check") {
      if (!args[0]) await sendTelegram(chatId, "Usage: /check &lt;token address or symbol&gt;");
      else {
        const mint = await resolveMint(args[0]);
        if (!mint) await sendTelegram(chatId, `No Solana token found for "${esc(args[0])}".`);
        else {
          const m = safetyMessage(await checkToken(mint));
          await sendTelegram(chatId, m.html, m.buttons);
        }
      }
    } else if (cmd === "/piggy") {
      const [sym, weekly, target, ...nameParts] = args;
      const sub = await getSubscription(chatId);
      if (!sub?.wallet) await sendTelegram(chatId, "First tell me your wallet: /wallet &lt;address&gt;");
      else if (!sym || !(Number(weekly) >= MIN_WEEKLY_USD) || !(Number(weekly) <= MAX_WEEKLY_USD) || !(Number(target) > 0)) {
        await sendTelegram(chatId, `Usage: /piggy JUP 10 500 Trip to Da Nang\nThe weekly amount must be between $${MIN_WEEKLY_USD} and $${MAX_WEEKLY_USD}.`);
      } else {
        const mint = await resolveMint(sym);
        if (!mint) throw new Error(`No Solana token found for ${sym}`);
        const r = await checkToken(mint);
        if (r.verdict === "high-risk") {
          await sendTelegram(chatId, `🔴 ${esc(r.symbol)} looks high-risk, so it can't be a piggy bank token. Try SOL, JUP or another token that passes /check.`);
        } else {
          const { token } = await getTokenMarket(mint);
          const name = nameParts.join(" ") || "My savings goal";
          await setSubscription(chatId, {
            ...sub,
            piggy: { mint, symbol: token.symbol, weeklyUsd: Number(weekly), targetUsd: Number(target), name },
          });
          await sendTelegram(chatId, `🐷 Goal set: <b>${esc(name)}</b>, saving $${Number(weekly)} of ${esc(token.symbol)} each week toward $${Number(target)}. Every Monday's digest will include a one-tap Blink to save.`);
        }
      }
    } else if (cmd === "/stop") {
      await removeSubscription(chatId);
      await sendTelegram(chatId, "Stopped. Send /wallet &lt;address&gt; any time to come back.");
    } else {
      await sendTelegram(chatId, HELP);
    }
  } catch (e: any) {
    await sendTelegram(chatId, `Sorry, something went wrong: ${esc(String(e?.message ?? e)).slice(0, 300)}`).catch(() => {});
  }
  return NextResponse.json({ ok: true });
}
