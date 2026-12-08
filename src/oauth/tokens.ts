import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/* Small signed blobs. Access tokens and the authorize-page state are `<prefix>.<base64url json>.<hmac>`: stateless
   to verify, short-lived, audience-bound. Refresh tokens and one-time codes are random and live in the store. */

const b64 = (s: string) => Buffer.from(s).toString("base64url");

export function sign(secret: string, prefix: string, payload: Record<string, unknown>): string {
  const body = b64(JSON.stringify(payload));
  const mac = createHmac("sha256", secret).update(`${prefix}.${body}`).digest("base64url");
  return `${prefix}.${body}.${mac}`;
}

export function verify<T extends { exp: number }>(secret: string, prefix: string, token: string, now = Date.now()): T | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== prefix) return null;
  const want = createHmac("sha256", secret).update(`${prefix}.${parts[1]}`).digest("base64url");
  if (parts[2].length !== want.length || !timingSafeEqual(Buffer.from(parts[2]), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], "base64url").toString()) as T;
    return typeof p.exp === "number" && now < p.exp ? p : null;
  } catch {
    return null;
  }
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("base64url");

/** PKCE S256: BASE64URL(SHA256(verifier)) must equal the challenge sent at authorize. */
export function pkceOk(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const got = sha256(verifier);
  return got.length === challenge.length && timingSafeEqual(Buffer.from(got), Buffer.from(challenge));
}

/** Six digits from a CSPRNG. */
export function otpCode(): string {
  return String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
}
