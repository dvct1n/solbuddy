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

/** Set a field only if it does not exist yet. Returns true if this call wrote it (atomic in Redis). */
export async function hsetnx(key: string, field: string, value: string): Promise<boolean> {
  if (hasPersistentStore()) return Number(await redis(["HSETNX", key, field, value])) === 1;
  if (!mem.has(key)) mem.set(key, new Map());
  const m = mem.get(key)!;
  if (m.has(field)) return false;
  m.set(field, value);
  return true;
}

/** Take a lock that expires by itself. Returns true if this caller got it (atomic SET NX EX in Redis). */
const memLocks = new Map<string, number>();
export async function tryLock(key: string, ttlSeconds: number): Promise<boolean> {
  if (hasPersistentStore()) return (await redis(["SET", key, "1", "NX", "EX", ttlSeconds])) === "OK";
  const now = Date.now();
  if ((memLocks.get(key) ?? 0) > now) return false;
  memLocks.set(key, now + ttlSeconds * 1000);
  return true;
}

/** Increment a counter that expires by itself (the TTL is set when it is created). Returns the new value. */
const memCounters = new Map<string, { n: number; until: number }>();
export async function incrWithTtl(key: string, ttlSeconds: number): Promise<number> {
  if (hasPersistentStore()) {
    const n = Number(await redis(["INCR", key]));
    if (n === 1) await redis(["EXPIRE", key, ttlSeconds]);
    return n;
  }
  const now = Date.now();
  const c = memCounters.get(key);
  const next = c && c.until > now ? { n: c.n + 1, until: c.until } : { n: 1, until: now + ttlSeconds * 1000 };
  memCounters.set(key, next);
  return next.n;
}

/** A plain value that expires by itself (SET EX). */
const memValues = new Map<string, { v: string; until: number }>();
export async function setEx(key: string, value: string, ttlSeconds: number) {
  if (hasPersistentStore()) return redis(["SET", key, value, "EX", ttlSeconds]);
  memValues.set(key, { v: value, until: Date.now() + ttlSeconds * 1000 });
}
export async function getValue(key: string): Promise<string | null> {
  if (hasPersistentStore()) return redis(["GET", key]);
  const m = memValues.get(key);
  return m && m.until > Date.now() ? m.v : null;
}

/** Release a lock taken with tryLock. */
export async function releaseLock(key: string) {
  if (hasPersistentStore()) return redis(["DEL", key]);
  memLocks.delete(key);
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
