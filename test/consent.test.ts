import { describe, expect, it } from "vitest";
import { canonical, prepareConsent, requireConsent, signConsent, verifyConsent, CONSENT_TTL_MS } from "../src/consent";
import { brand } from "./fixture";

const data = { service: "visit", start: "2026-12-10T10:00:00+08:00", name: "Ann", phone: "+6591234567" };

describe("consent", () => {
  it("canonical json ignores key order and undefined", () => {
    expect(canonical({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe(canonical({ a: [2, { c: undefined, d: 1 }], b: 1 }));
  });
  it("accepts the same data inside 15 minutes", () => {
    const { token } = signConsent("s", "booking", data, 1000);
    expect(verifyConsent("s", token, "booking", data, 1000 + CONSENT_TTL_MS - 1)).toEqual({ ok: true });
  });
  it("rejects expiry, changed data, another action, another secret, junk", () => {
    const { token } = signConsent("s", "booking", data, 1000);
    expect(verifyConsent("s", token, "booking", data, 1000 + CONSENT_TTL_MS + 1)).toEqual({ ok: false, reason: "expired" });
    expect(verifyConsent("s", token, "booking", { ...data, phone: "+6590000000" }, 2000)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyConsent("s", token, "cancel", data, 2000)).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyConsent("other", token, "booking", data, 2000)).toEqual({ ok: false, reason: "invalid" });
    expect(verifyConsent("s", "abc", "booking", data)).toEqual({ ok: false, reason: "invalid" });
    expect(verifyConsent("s", undefined, "booking", data)).toEqual({ ok: false, reason: "missing" });
  });
  it("prepare then require: needs token and user_confirmed true", () => {
    const p = prepareConsent(brand, { action: "booking", data, summary: "s", shared: { name: "Ann", phone: "+6591234567" }, purpose: "book a visit", confirmTool: "confirm_booking" });
    expect(p.privacy_notice).toContain("Test Brand Pte Ltd");
    expect(p.privacy_notice).toContain("https://example.test/privacy");
    expect(requireConsent(brand, { confirm_token: p.confirm_token, user_confirmed: true }, "booking", data)).toBeNull();
    expect(requireConsent(brand, { confirm_token: p.confirm_token }, "booking", data)).toMatch(/not confirmed/);
    expect(requireConsent(brand, { confirm_token: p.confirm_token, user_confirmed: "yes" }, "booking", data)).toMatch(/not confirmed/);
    expect(requireConsent(brand, { user_confirmed: true }, "booking", data)).toMatch(/prepare step/);
    expect(requireConsent(brand, { confirm_token: p.confirm_token, user_confirmed: true }, "booking", { ...data, name: "Bob" })).toMatch(/differ/);
  });
});
