import { createHmac, createHash, timingSafeEqual } from "node:crypto";
import type { BrandConfig } from "./config";
import { consentNotice } from "./privacy";

/* Two-step writes. prepare_* validates, shows the person exactly what will be shared and done, and returns a confirm
   token. The write tool needs that token and user_confirmed: true, and the data it is given must be the same data the
   token was made for. The token is an HMAC over (action, hash of the data, expiry), valid for 15 minutes, so it needs
   no database. A model cannot skip the first step, and cannot change the booking between the steps. */

export const CONSENT_TTL_MS = 15 * 60_000;

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString();

/** Stable JSON: keys sorted, undefined dropped, so the same data always hashes the same. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

const hashData = (data: unknown) => createHash("sha256").update(canonical(data)).digest("hex").slice(0, 32);
const mac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function signConsent(secret: string, action: string, data: unknown, now = Date.now()): { token: string; expiresAt: string } {
  const exp = now + CONSENT_TTL_MS;
  const body = b64(JSON.stringify({ a: action, h: hashData(data), e: exp }));
  return { token: `${body}.${mac(secret, body)}`, expiresAt: new Date(exp).toISOString() };
}

export type ConsentCheck = { ok: true } | { ok: false; reason: "missing" | "invalid" | "expired" | "mismatch" | "not_confirmed" };

export function verifyConsent(secret: string, token: unknown, action: string, data: unknown, now = Date.now()): ConsentCheck {
  if (typeof token !== "string" || !token) return { ok: false, reason: "missing" };
  const [body, sig] = token.split(".");
  if (!body || !sig) return { ok: false, reason: "invalid" };
  const want = mac(secret, body);
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return { ok: false, reason: "invalid" };
  let p: { a: string; h: string; e: number };
  try {
    p = JSON.parse(unb64(body));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (p.a !== action) return { ok: false, reason: "mismatch" };
  if (now > p.e) return { ok: false, reason: "expired" };
  if (p.h !== hashData(data)) return { ok: false, reason: "mismatch" };
  return { ok: true };
}

export interface PrepareResult {
  summary: string;
  shared_data: Record<string, string>;
  privacy_notice: string;
  confirm_token: string;
  expires_at: string;
  next_step: string;
}

/** Builds the prepare reply. `data` is what the write tool will be given again; it is hashed into the token. */
export function prepareConsent(
  b: BrandConfig,
  o: { action: string; data: unknown; summary: string; shared: Record<string, string>; purpose: string; confirmTool: string },
): PrepareResult {
  const secret = b.secret();
  if (!secret) throw new Error("Agent kit secret is not set.");
  const { token, expiresAt } = signConsent(secret, o.action, o.data);
  return {
    summary: o.summary,
    shared_data: o.shared,
    privacy_notice: consentNotice(b, Object.keys(o.shared), o.purpose),
    confirm_token: token,
    expires_at: expiresAt,
    next_step: `Show the person the summary and the privacy notice. Only if they clearly agree, call ${o.confirmTool} with the same details, this confirm_token and user_confirmed: true.`,
  };
}

const REASONS: Record<string, string> = {
  missing: "No confirm_token. Call the prepare step first and show the person what will be shared.",
  invalid: "The confirm_token is not valid. Call the prepare step again.",
  expired: "The confirm_token expired (valid 15 minutes). Call the prepare step again and ask the person to confirm again.",
  mismatch: "The details differ from what the person confirmed. Call the prepare step again with the final details.",
  not_confirmed: "The person has not confirmed. Ask them, and only then set user_confirmed: true.",
};

/** Gate for the write tool. Returns null when the write may go ahead, else the message to hand back. */
export function requireConsent(b: BrandConfig, args: { confirm_token?: unknown; user_confirmed?: unknown }, action: string, data: unknown): string | null {
  if (args.user_confirmed !== true) return REASONS.not_confirmed;
  const secret = b.secret();
  if (!secret) return "This service is not set up for confirmations right now.";
  const v = verifyConsent(secret, args.confirm_token, action, data);
  return v.ok ? null : REASONS[v.reason];
}
