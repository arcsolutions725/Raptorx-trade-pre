/**
 * A small fixed-window rate limiter, per key (e.g. user id + action).
 *
 * In memory, so each server instance counts separately: it stops bursts and
 * scripted abuse from one client, not a distributed attack. For production
 * traffic, back it with a shared store (e.g. Upstash Redis) behind the same
 * function.
 */
import { ApiError } from "./apiError";

const windows = new Map<string, { start: number; count: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 50_000) {
      for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    }
    return;
  }
  w.count += 1;
  if (w.count > limit) {
    const retryAfter = Math.max(1, Math.ceil((w.start + windowMs - now) / 1000));
    throw new ApiError(429, "RATE_LIMITED", "Too many requests. Please wait a moment.", undefined, retryAfter);
  }
}

/** The client's IP for rate limits and security logs (first X-Forwarded-For hop). */
export function clientIp(request: Request): string {
  const xff = request.headers.get("x-forwarded-for");
  const ip = xff?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}
