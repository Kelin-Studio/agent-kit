import { describe, expect, it } from "vitest";
import { MemoryRateStore, RecentSet, clientIp } from "../src/limits";

describe("limits", () => {
  it("allows max hits then blocks until the window passes", () => {
    const s = new MemoryRateStore();
    expect(s.hit("k", 2, 1000, 0).ok).toBe(true);
    expect(s.hit("k", 2, 1000, 10).ok).toBe(true);
    const v = s.hit("k", 2, 1000, 20);
    expect(v.ok).toBe(false);
    expect(v.retryAfter).toBe(1);
    expect(s.hit("k", 2, 1000, 1100).ok).toBe(true);
  });
  it("RecentSet expires", () => {
    const r = new RecentSet(100);
    r.add("a", 0);
    expect(r.has("a", 50)).toBe(true);
    expect(r.has("a", 200)).toBe(false);
  });
  it("clientIp", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});
