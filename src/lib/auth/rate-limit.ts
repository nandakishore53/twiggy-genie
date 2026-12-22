import { AppError } from "@/lib/api/errors";

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();
const MAX_BUCKETS = 5_000;

function cleanupExpired(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
  if (buckets.size >= MAX_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey) buckets.delete(oldestKey);
  }
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || "unknown";
}

/**
 * Proportionate best-effort per-isolate sliding-window rate limiter suitable for
 * serverless deployments without paid Redis/KV dependencies.
 * NOTE: Limits are enforced per running serverless instance, not globally across regions.
 */
export function enforceRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  message?: string;
}): void {
  const now = Date.now();
  cleanupExpired(now);

  const existing = buckets.get(params.key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(params.key, { count: 1, resetAt: now + params.windowMs });
    return;
  }

  existing.count += 1;
  if (existing.count > params.limit) {
    throw new AppError(
      "RATE_LIMITED",
      params.message ?? "Too many requests. Please wait and try again.",
      429,
    );
  }
}

export function _resetRateLimiterForTests(): void {
  buckets.clear();
}
