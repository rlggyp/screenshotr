import type { MiddlewareHandler } from "hono";
import { basename } from "node:path";
import { config } from "../config";

interface CachedEntry {
  expiresAt: number;
  data?: unknown;
  promise?: Promise<unknown>;
}

const MAX_CACHE_ENTRIES = 2000;
const cache = new Map<string, CachedEntry>();

export function getCachedResponse(key: string): Promise<unknown> | unknown | null {
  const cached = cache.get(key);
  if (!cached) return null;

  if (Date.now() > cached.expiresAt) {
    cache.delete(key);
    return null;
  }

  if (cached.promise) {
    return cached.promise;
  }

  return cached.data ?? null;
}

export function setPendingResponse(key: string, promise: Promise<unknown>): void {
  ensureCapacity();
  cache.set(key, {
    expiresAt: Date.now() + config.idempotencyTtlSecs * 1000,
    promise,
  });
}

export function setCachedResponse(key: string, data: unknown): void {
  ensureCapacity();
  cache.set(key, {
    expiresAt: Date.now() + config.idempotencyTtlSecs * 1000,
    data,
  });
}

export function deleteCachedResponse(key: string): void {
  cache.delete(key);
}

function ensureCapacity(): void {
  const now = Date.now();
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of cache.entries()) {
      if (now > v.expiresAt) cache.delete(k);
    }
  }

  while (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
    else break;
  }
}

export const idempotencyMiddleware: MiddlewareHandler = async (c, next) => {
  const idempotencyKey = c.req.header("Idempotency-Key");
  if (!idempotencyKey) {
    await next();
    return;
  }

  const cached = getCachedResponse(idempotencyKey);
  if (cached) {
    c.set("cached", true);
    const data = (await cached) as { image_url: string };
    c.set("image", basename(data.image_url));
    return c.json(data);
  }

  await next();
};
