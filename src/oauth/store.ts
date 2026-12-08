/* Storage adapter for OAuth state (clients, one-time codes, refresh tokens, OTP attempts). Anything with get, put
   with a lifetime, and delete will do. MemoryStore is for tests and single-process use only: on serverless the
   instances do not share memory, so a deployed brand needs a shared store such as upstashStore. */

export interface KitStore {
  get<T = unknown>(key: string): Promise<T | null>;
  put(key: string, value: unknown, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
}

export class MemoryStore implements KitStore {
  private m = new Map<string, { v: unknown; exp: number }>();
  async get<T>(key: string): Promise<T | null> {
    const e = this.m.get(key);
    if (!e) return null;
    if (Date.now() > e.exp) {
      this.m.delete(key);
      return null;
    }
    return e.v as T;
  }
  async put(key: string, value: unknown, ttlSec: number) {
    this.m.set(key, { v: value, exp: Date.now() + ttlSec * 1000 });
  }
  async del(key: string) {
    this.m.delete(key);
  }
}

/** Upstash Redis over its REST API (works on Vercel and Workers, no client library). */
export function upstashStore(url: string, token: string, fetchImpl: typeof fetch = fetch): KitStore {
  const call = async (cmd: (string | number)[]) => {
    const res = await fetchImpl(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(cmd) });
    if (!res.ok) throw new Error(`Store error ${res.status}`);
    return ((await res.json()) as { result: unknown }).result;
  };
  return {
    async get<T>(key: string) {
      const r = await call(["GET", `kit:${key}`]);
      return typeof r === "string" ? (JSON.parse(r) as T) : null;
    },
    async put(key, value, ttlSec) {
      await call(["SET", `kit:${key}`, JSON.stringify(value), "EX", Math.max(1, Math.floor(ttlSec))]);
    },
    async del(key) {
      await call(["DEL", `kit:${key}`]);
    },
  };
}
