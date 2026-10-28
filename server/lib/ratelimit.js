import { config } from '../config.js';
import { HttpError } from './http.js';

const buckets = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}, 60_000).unref();

// Fixed-window limiter, in memory. Fine for one server process.
export function rateLimit(key, limit, windowMs, message = 'You’re doing that a lot. Give it a moment and try again.') {
  if (!withinLimit(key, limit, windowMs)) throw new HttpError(429, message);
}

// The same count without the error: false once `key` has been used more than `limit` times this window.
export function withinLimit(key, limit, windowMs) {
  if (!config.rateLimits) return true;
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= limit;
}
