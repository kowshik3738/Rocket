/**
 * Edge Rate Limiter for Cloudflare Workers
 *
 * Tracks per-IP request frequency within a sliding window in edge isolate memory.
 */

interface RateLimitRecord {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, RateLimitRecord>();

const WINDOW_MS = 60_000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 120; // 120 requests per minute per client IP

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetInSeconds: number;
}

export function checkRateLimit(
  clientIp: string,
  maxRequests: number = MAX_REQUESTS_PER_WINDOW,
  windowMs: number = WINDOW_MS
): RateLimitResult {
  const now = Date.now();
  const record = ipBuckets.get(clientIp);

  if (!record || now >= record.resetAt) {
    ipBuckets.set(clientIp, {
      count: 1,
      resetAt: now + windowMs,
    });

    return {
      allowed: true,
      limit: maxRequests,
      remaining: maxRequests - 1,
      resetInSeconds: Math.ceil(windowMs / 1000),
    };
  }

  record.count += 1;
  const remaining = Math.max(0, maxRequests - record.count);
  const resetInSeconds = Math.ceil(Math.max(0, record.resetAt - now) / 1000);

  // Periodically clean up expired entries if map grows large
  if (ipBuckets.size > 5000) {
    for (const [ip, rec] of ipBuckets.entries()) {
      if (now >= rec.resetAt) {
        ipBuckets.delete(ip);
      }
    }
  }

  return {
    allowed: record.count <= maxRequests,
    limit: maxRequests,
    remaining,
    resetInSeconds,
  };
}

export function getRateLimitHeaders(result: RateLimitResult): Record<string, string> {
  return {
    'X-RateLimit-Limit': String(result.limit),
    'X-RateLimit-Remaining': String(result.remaining),
    'X-RateLimit-Reset': String(result.resetInSeconds),
  };
}
