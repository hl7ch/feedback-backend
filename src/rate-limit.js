/** Fixed-window counter per client address, kept in memory. */
export class RateLimiter {
  constructor({ max, windowSeconds }, now = () => Date.now()) {
    this.max = max;
    this.windowMs = windowSeconds * 1000;
    this.now = now;
    this.hits = new Map();
  }

  /** Counts one hit for `key` and returns true if it is still within the limit. */
  allow(key) {
    if (this.max === 0) return true;
    const now = this.now();
    if (this.hits.size > 10_000) this.prune(now);
    const entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.max;
  }

  retryAfterSeconds(key) {
    const entry = this.hits.get(key);
    return entry ? Math.max(1, Math.ceil((entry.resetAt - this.now()) / 1000)) : 1;
  }

  prune(now) {
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }
}
