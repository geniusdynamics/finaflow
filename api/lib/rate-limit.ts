import { Context, Next } from "hono";

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

interface EndpointRateLimit {
  windowMs: number;
  max: number;
}

const globalStore = new Map<string, RateLimitEntry>();
const endpointStores = new Map<string, Map<string, RateLimitEntry>>();
const limiterStores: Array<Map<string, RateLimitEntry>> = [];

function getClientIp(c: Context): string {
  return c.req.header("x-forwarded-for") || c.req.header("x-real-ip") || "unknown";
}

function checkRateLimit(store: Map<string, RateLimitEntry>, key: string, windowMs: number, max: number, c: Context): boolean {
  const now = Date.now();
  let entry = store.get(key);

  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    store.set(key, entry);
  }

  entry.count++;

  c.res.headers.set("X-RateLimit-Limit", String(max));
  c.res.headers.set("X-RateLimit-Remaining", String(Math.max(0, max - entry.count)));
  c.res.headers.set("X-RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));

  if (entry.count > max) {
    const retryAfter = Math.ceil((entry.resetAt - now) / 1000);
    c.res.headers.set("Retry-After", String(retryAfter));
    return false;
  }
  return true;
}

export function createRateLimiter(windowMs: number, max: number) {
  // Each limiter counts in its own store, so a login counts once for login.
  const store = new Map<string, RateLimitEntry>();
  limiterStores.push(store);
  return async (c: Context, next: Next) => {
    const ip = getClientIp(c);
    if (!checkRateLimit(store, ip, windowMs, max, c)) {
      console.warn(`[rate-limit] global limit exceeded for IP: ${ip}`);
      return c.json({ error: "Too many requests. Please try again later." }, 429);
    }
    await next();
  };
}

export function createEndpointRateLimiter(endpointKey: string, opts: EndpointRateLimit) {
  let store = endpointStores.get(endpointKey);
  if (!store) {
    store = new Map();
    endpointStores.set(endpointKey, store);
  }

  return async (c: Context, next: Next) => {
    const ip = getClientIp(c);
    if (!checkRateLimit(store!, ip, opts.windowMs, opts.max, c)) {
      console.warn(`[rate-limit] endpoint ${endpointKey} limit exceeded for IP: ${ip}`);
      return c.json({ error: "Too many requests. Please try again later." }, 429);
    }
    await next();
  };
}

export const loginLimiter = createRateLimiter(60 * 1000, 10);
export const apiLimiter = createRateLimiter(60 * 1000, 500);
export const lookupAccountLimiter = createEndpointRateLimiter("lookupAccount", { windowMs: 60 * 1000, max: 120 });

/** Rate limiter for subscription write procedures (120 req/min per IP). */
export const subscriptionWriteLimiter = createEndpointRateLimiter("subscription-write", { windowMs: 60 * 1000, max: 120 });

/** Rate limiter for the external /api/v1/ integration endpoints (100 req/min per IP). */
export const integrationLimiter = createEndpointRateLimiter("integration", { windowMs: 60 * 1000, max: 100 });

/** Stricter limiter for CPU-heavy statement parsing/import (20 req/min per IP). */
export const statementParseLimiter = createEndpointRateLimiter("statement-parse", { windowMs: 60 * 1000, max: 20 });

/** Rate limiter for Fina Connect pairing endpoints (30 req/min per IP — prevents brute-force). */
export const connectLimiter = createEndpointRateLimiter("connect", { windowMs: 60 * 1000, max: 30 });

export function clearRateLimitStore(): void {
  globalStore.clear();
  endpointStores.clear();
  for (const store of limiterStores) store.clear();
}
