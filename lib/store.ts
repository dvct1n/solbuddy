import "server-only";
// Tiny key-value store. Uses Upstash Redis over REST when configured, otherwise an in-memory map
// (fine for local development; subscriptions are lost on restart).

// UPSTASH_* when set by hand; KV_REST_API_* when Upstash is connected through Vercel's Storage integration.
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const mem = new Map<string, Map<string, string>>();

async function redis(cmd: (string | number)[]): Promise<any> {
  const res = await fetch(URL_!, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Redis error ${res.status}`);
  return (await res.json()).result;
}

export const hasPersistentStore = () => Boolean(URL_ && TOKEN);

export async function hset(key: string, field: string, value: string) {
  if (hasPersistentStore()) return redis(["HSET", key, field, value]);
  if (!mem.has(key)) mem.set(key, new Map());
  mem.get(key)!.set(field, value);
}

export async function hdel(key: string, field: string) {
  if (hasPersistentStore()) return redis(["HDEL", key, field]);
  mem.get(key)?.delete(field);
}

export async function hget(key: string, field: string): Promise<string | null> {
  if (hasPersistentStore()) return redis(["HGET", key, field]);
  return mem.get(key)?.get(field) ?? null;
}

export async function hgetall(key: string): Promise<Record<string, string>> {
  if (hasPersistentStore()) {
    const arr: string[] = (await redis(["HGETALL", key])) ?? [];
    const out: Record<string, string> = {};
    for (let i = 0; i < arr.length; i += 2) out[arr[i]] = arr[i + 1];
    return out;
  }
  return Object.fromEntries(mem.get(key) ?? []);
}

// ---- Domain helpers ----
export type Subscription = { wallet: string; piggy?: PiggyGoal };
export type PiggyGoal = { mint: string; symbol: string; weeklyUsd: number; targetUsd: number; name: string };

const SUBS = "solbuddy:subs";

export async function getSubscription(chatId: string): Promise<Subscription | null> {
  const v = await hget(SUBS, chatId);
  return v ? (JSON.parse(v) as Subscription) : null;
}
export async function setSubscription(chatId: string, sub: Subscription) {
  await hset(SUBS, chatId, JSON.stringify(sub));
}
export async function removeSubscription(chatId: string) {
  await hdel(SUBS, chatId);
}
export async function allSubscriptions(): Promise<[string, Subscription][]> {
  const all = await hgetall(SUBS);
  return Object.entries(all).map(([k, v]) => [k, JSON.parse(v) as Subscription]);
}
