import "server-only";
import type { Digest } from "./digest";
import type { SafetyReport } from "./safety";
import { APP_URL, MAX_WEEKLY_USD, MIN_WEEKLY_USD, blinkUrl } from "./constants";
import { usd } from "./scoring";

type Button = { text: string; url: string };

export async function sendTelegram(chatId: string | number, html: string, buttons: Button[][] = []) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  // Telegram only accepts https:// buttons; drop them when running locally.
  const keyboard = buttons.map((row) => row.filter((b) => b.url.startsWith("https://"))).filter((r) => r.length);
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Telegram sendMessage ${res.status}: ${await res.text()}`);
}

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const ATTRIBUTION = `\n<i>Data provided by <a href="https://www.coingecko.com/en/api">CoinGecko</a></i>`;

export function digestMessage(d: Digest): { html: string; buttons: Button[][] } {
  const short = `${d.wallet.slice(0, 4)}…${d.wallet.slice(-4)}`;
  const lines = [`<b>🐷 Your weekly SolBuddy digest</b> · <code>${short}</code>`, `Wallet health: <b>${d.health.grade}</b> (${d.health.score}/100)`, ""];
  for (const s of d.summary) lines.push(`• ${esc(s)}`);
  if (d.lines.length) {
    lines.push("", "<b>Top holdings</b>");
    for (const l of d.lines.slice(0, 6)) {
      const ch = l.change7dPct == null ? "new / no 7d data" : `${l.change7dPct >= 0 ? "▲" : "▼"} ${Math.abs(l.change7dPct).toFixed(1)}% 7d`;
      const risk = l.risk?.verdict === "high-risk" ? " ⚠️" : l.risk?.verdict === "be-careful" ? " ⚡" : "";
      lines.push(`${esc(l.symbol)}${risk}: ${usd(l.valueUsd)} (${ch})`);
    }
  }
  lines.push(ATTRIBUTION);
  const buttons: Button[][] = [[
    { text: "📊 Full report", url: `${APP_URL}/wallet?address=${d.wallet}` },
    { text: "🎁 Share my week", url: `${APP_URL}/w/${d.wallet}` },
  ]];
  if (d.piggy) {
    const g = d.piggy.goal;
    // Same range as the DCA Action, so the button always opens a working Blink (older goals may be larger).
    const weekly = Math.max(MIN_WEEKLY_USD, Math.min(MAX_WEEKLY_USD, Number(g.weeklyUsd) || MIN_WEEKLY_USD));
    buttons.push([
      {
        text: `🐷 Save this week: $${weekly} of ${g.symbol}`,
        url: blinkUrl(`/api/actions/dca?mint=${g.mint}&usd=${weekly}`),
      },
    ]);
  }
  for (const w of d.warnings.slice(0, 2)) {
    buttons.push([{ text: `⚠️ Why is ${w.symbol} risky?`, url: `${APP_URL}/?token=${w.mint}` }]);
  }
  return { html: lines.join("\n"), buttons };
}

export function safetyMessage(r: SafetyReport): { html: string; buttons: Button[][] } {
  const icon = r.verdict === "looks-ok" ? "🟢" : r.verdict === "be-careful" ? "🟡" : "🔴";
  const lines = [`${icon} <b>${esc(r.symbol)}</b> safety score: <b>${r.score}/100</b>`, esc(r.headline), ""];
  if (r.rugOdds) lines.splice(2, 0, r.rugOdds.model
    ? `🎲 ${Math.round(r.rugOdds.model.p * 100)}% chance to lose 70%+ within 24h (learned from ${r.rugOdds.model.graded} graded calls, receipts: ${APP_URL}/calls)`
    : `🎲 ${Math.round(r.rugOdds.crashRate * 10)}/10 new tokens with a score like this crashed within 24h (${r.rugOdds.graded} graded calls, receipts: ${APP_URL}/calls)`);
  for (const c of r.checks) {
    const s = c.status === "ok" ? "✅" : c.status === "warn" ? "⚠️" : c.status === "bad" ? "❌" : "❔";
    lines.push(`${s} ${esc(c.title)}${c.value ? ` (${esc(c.value)})` : ""}`);
  }
  lines.push(ATTRIBUTION);
  const buttons: Button[][] = [[{ text: "🔍 Full report", url: `${APP_URL}/t/${r.address}` }]];
  if (r.verdict !== "high-risk") buttons.push([{ text: `💱 Buy ${r.symbol} (Blink)`, url: blinkUrl(`/api/actions/swap?mint=${r.address}`) }]);
  return { html: lines.join("\n"), buttons };
}
