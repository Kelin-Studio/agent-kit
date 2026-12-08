/* Best-effort rate limits. State lives in the memory of one serverless instance, so a limit holds per instance and
   stops a runaway agent loop. The hard protection for writes is the consent token, the per-address cap and the
   one-per-hour repeat check in the tool itself. Swap in a shared store through RateStore if a brand needs one. */

export type Verdict = { ok: boolean; retryAfter: number };

export interface RateStore {
  hit(key: string, max: number, windowMs: number, now?: number): Verdict;
}

export class MemoryRateStore implements RateStore {
  private buckets = new Map<string, number[]>();
  private lastSweep = 0;

  hit(key: string, max: number, windowMs: number, now = Date.now()): Verdict {
    if (now - this.lastSweep > 60_000) {
      this.lastSweep = now;
      for (const [k, v] of this.buckets) if (!v.length || now - v[v.length - 1] > 3_600_000) this.buckets.delete(k);
    }
    const recent = (this.buckets.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      this.buckets.set(key, recent);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000)) };
    }
    recent.push(now);
    this.buckets.set(key, recent);
    return { ok: true, retryAfter: 0 };
  }
}

const shared = new MemoryRateStore();
export const hit = (key: string, max: number, windowMs: number, now?: number) => shared.hit(key, max, windowMs, now);

/** The caller's address as Vercel or Cloudflare forwards it. */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || headers.get("cf-connecting-ip") || headers.get("x-real-ip") || "unknown";
}

/** Remembers a key for `ttlMs` so a repeat of the same write inside the window can be answered as already done. */
export class RecentSet {
  private seen = new Map<string, number>();
  constructor(private ttlMs = 3_600_000) {}
  has(key: string, now = Date.now()): boolean {
    for (const [k, t] of this.seen) if (now - t > this.ttlMs) this.seen.delete(k);
    return this.seen.has(key);
  }
  add(key: string, now = Date.now()) {
    this.seen.set(key, now);
  }
}
