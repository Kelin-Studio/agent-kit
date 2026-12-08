import type { BrandConfig } from "../config";
import { hit } from "../limits";
import type { AuthProvider } from "../server";
import type { AuthInfo } from "../tool";
import { loadClient, redirectMatches, registerClient } from "./clients";
import { authorizePage } from "./page";
import type { KitStore } from "./store";
import { otpCode, pkceOk, randomToken, sha256, sign, verify } from "./tokens";

/* A small OAuth 2.1 authorization server plus the protected-resource metadata an MCP client needs (RFC 9728, RFC 8414).
   Sign-in is an email and a one-time code, so no Google dependency. The client only sees standard OAuth.
   What it does: real 401 with WWW-Authenticate (see createAuthProvider), PKCE S256 only, resource indicator checked,
   CIMD and DCR, short-lived access tokens, rotating refresh tokens, the consent page names the app and its redirect host. */

export interface OAuthConfig {
  brand: BrandConfig;
  store: KitStore;
  /** Sends the one-time code. Must go from the brand's own domain. */
  sendCode: (email: string, code: string) => Promise<void>;
  scopes?: string[];
  accessTtlSec?: number;
  fetchImpl?: typeof fetch;
}

const ACCESS_TTL = 3600;
const REFRESH_TTL = 30 * 86400;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const noStore = { "cache-control": "no-store", pragma: "no-cache" };

const jsonRes = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...noStore, "access-control-allow-origin": "*", ...extra } });
const oauthError = (error: string, description: string, status = 400) => jsonRes({ error, error_description: description }, status);

const secretOf = (c: OAuthConfig) => {
  const s = c.brand.secret();
  if (!s) throw new Error("Agent kit secret is not set.");
  return s;
};
const scopesOf = (c: OAuthConfig) => c.scopes ?? ["bookings"];
export const resourceMetadataUrl = (c: OAuthConfig) => `${c.brand.siteUrl}/.well-known/oauth-protected-resource`;

export function protectedResourceMetadata(c: OAuthConfig) {
  return {
    resource: c.brand.mcpUrl,
    authorization_servers: [c.brand.siteUrl],
    scopes_supported: scopesOf(c),
    bearer_methods_supported: ["header"],
    resource_name: `${c.brand.name} MCP server`,
    resource_documentation: `${c.brand.siteUrl}/agents`,
  };
}

export function authServerMetadata(c: OAuthConfig) {
  const o = c.brand.siteUrl;
  return {
    issuer: o,
    authorization_endpoint: `${o}/oauth/authorize`,
    token_endpoint: `${o}/oauth/token`,
    registration_endpoint: `${o}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    scopes_supported: scopesOf(c),
  };
}

export function createAuthProvider(c: OAuthConfig): AuthProvider {
  return {
    async authenticate(req) {
      const h = req.headers.get("authorization") ?? "";
      const m = /^Bearer\s+(\S+)$/i.exec(h);
      const secret = c.brand.secret();
      if (!m || !secret) return null;
      const p = verify<{ sub: string; cid: string; scp: string[]; aud: string; exp: number }>(secret, "at1", m[1]);
      if (!p || p.aud !== c.brand.mcpUrl) return null;
      return { email: p.sub, clientId: p.cid, scopes: p.scp } satisfies AuthInfo;
    },
    challenge: () => `Bearer resource_metadata="${resourceMetadataUrl(c)}", scope="${scopesOf(c).join(" ")}"`,
  };
}

interface AuthParams {
  cid: string;
  ru: string;
  st: string;
  cc: string;
  res: string;
  scp: string;
}
interface Blob extends AuthParams {
  exp: number;
  email?: string;
  txn?: string;
}

function readParams(u: URLSearchParams, c: OAuthConfig): AuthParams | { error: string } {
  if (u.get("response_type") !== "code") return { error: "response_type must be code." };
  const cc = u.get("code_challenge") ?? "";
  if (u.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(cc)) return { error: "PKCE with code_challenge_method S256 is required." };
  const res = u.get("resource") ?? c.brand.mcpUrl;
  if (res !== c.brand.mcpUrl) return { error: "Unknown resource." };
  const asked = (u.get("scope") ?? "").split(/\s+/).filter((s) => scopesOf(c).includes(s));
  return { cid: u.get("client_id") ?? "", ru: u.get("redirect_uri") ?? "", st: (u.get("state") ?? "").slice(0, 500), cc, res, scp: (asked.length ? asked : scopesOf(c)).join(" ") };
}

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'", ...noStore } });

async function authorize(req: Request, c: OAuthConfig): Promise<Response> {
  const secret = secretOf(c);
  const fetchImpl = c.fetchImpl ?? fetch;
  let blob: Blob;
  let form: FormData | null = null;

  if (req.method === "POST") {
    form = await req.formData().catch(() => null);
    const raw = form?.get("blob");
    const b = typeof raw === "string" ? verify<Blob>(secret, "ax1", raw) : null;
    if (!b) return html(authorizePage(c.brand, { stage: "error", message: "This sign-in link expired. Go back to the app and try again." }), 400);
    blob = b;
  } else {
    const u = new URL(req.url).searchParams;
    const p = readParams(u, c);
    if ("error" in p) return html(authorizePage(c.brand, { stage: "error", message: p.error }), 400);
    blob = { ...p, exp: Date.now() + 15 * 60_000 };
  }

  const client = await loadClient(c.store, blob.cid, fetchImpl);
  if (!client) return html(authorizePage(c.brand, { stage: "error", message: "This app is not recognised." }), 400);
  if (!redirectMatches(client.redirectUris, blob.ru)) return html(authorizePage(c.brand, { stage: "error", message: "The return address is not registered for this app." }), 400);
  const redirectHost = new URL(blob.ru).host;
  const view = { clientName: client.name, redirectHost };

  const stateBlob = (extra: Partial<Blob>) => sign(secret, "ax1", { ...blob, ...extra, exp: Date.now() + 15 * 60_000 });
  const ip = (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();

  if (!form) return html(authorizePage(c.brand, { stage: "email", blob: stateBlob({}), ...view }));

  const action = form.get("action");
  if (action === "send") {
    const email = String(form.get("email") ?? "").trim().toLowerCase().slice(0, 200);
    if (!EMAIL.test(email)) return html(authorizePage(c.brand, { stage: "email", blob: stateBlob({}), ...view, message: "Please check the email address." }), 400);
    if (!hit(`otp-ip:${ip}`, 10, 3_600_000).ok || !hit(`otp-email:${email}`, 3, 3_600_000).ok) {
      return html(authorizePage(c.brand, { stage: "email", blob: stateBlob({}), ...view, message: "Too many codes requested. Try again in an hour." }), 429);
    }
    const code = otpCode();
    const txn = randomToken(12);
    await c.store.put(`otp:${txn}`, { h: sha256(`${secret}:${txn}:${code}`), tries: 0, email }, 600);
    await c.sendCode(email, code);
    return html(authorizePage(c.brand, { stage: "code", blob: stateBlob({ email, txn }), ...view, email }));
  }

  if (action === "verify" && blob.email && blob.txn) {
    const rec = await c.store.get<{ h: string; tries: number; email: string }>(`otp:${blob.txn}`);
    const code = String(form.get("code") ?? "").replace(/\s/g, "");
    const again = (message: string) => html(authorizePage(c.brand, { stage: "code", blob: stateBlob({}), ...view, email: blob.email, message }), 400);
    if (!rec || rec.email !== blob.email) return again("That code has expired. Go back and ask for a new one.");
    if (rec.tries >= 5) {
      await c.store.del(`otp:${blob.txn}`);
      return again("Too many wrong codes. Ask for a new one.");
    }
    if (rec.h !== sha256(`${secret}:${blob.txn}:${code}`)) {
      await c.store.put(`otp:${blob.txn}`, { ...rec, tries: rec.tries + 1 }, 600);
      return again("That code is not right.");
    }
    await c.store.del(`otp:${blob.txn}`);
    const authCode = randomToken(32);
    await c.store.put(`code:${sha256(authCode)}`, { email: blob.email, cid: blob.cid, ru: blob.ru, cc: blob.cc, res: blob.res, scp: blob.scp }, 300);
    const to = new URL(blob.ru);
    to.searchParams.set("code", authCode);
    if (blob.st) to.searchParams.set("state", blob.st);
    return new Response(null, { status: 302, headers: { location: to.toString(), ...noStore } });
  }
  return html(authorizePage(c.brand, { stage: "error", message: "Something went wrong. Go back to the app and try again." }), 400);
}

async function issue(c: OAuthConfig, email: string, cid: string, scp: string, secret: string) {
  const ttl = c.accessTtlSec ?? ACCESS_TTL;
  const access = sign(secret, "at1", { sub: email, cid, scp: scp.split(" "), aud: c.brand.mcpUrl, exp: Date.now() + ttl * 1000 });
  const refresh = randomToken(32);
  await c.store.put(`rt:${sha256(refresh)}`, { email, cid, scp }, REFRESH_TTL);
  return { access_token: access, token_type: "Bearer", expires_in: ttl, refresh_token: refresh, scope: scp };
}

async function token(req: Request, c: OAuthConfig): Promise<Response> {
  const secret = secretOf(c);
  const f = await req.formData().catch(() => null);
  if (!f) return oauthError("invalid_request", "Send application/x-www-form-urlencoded.");
  const grant = String(f.get("grant_type") ?? "");
  const cid = String(f.get("client_id") ?? "");

  if (grant === "authorization_code") {
    const code = String(f.get("code") ?? "");
    const key = `code:${sha256(code)}`;
    const rec = await c.store.get<{ email: string; cid: string; ru: string; cc: string; res: string; scp: string }>(key);
    await c.store.del(key); // one use, even when the rest fails
    if (!rec) return oauthError("invalid_grant", "The code is unknown, used or expired.");
    if (rec.cid !== cid) return oauthError("invalid_grant", "client_id does not match.");
    if (rec.ru !== String(f.get("redirect_uri") ?? "")) return oauthError("invalid_grant", "redirect_uri does not match.");
    if (!pkceOk(String(f.get("code_verifier") ?? ""), rec.cc)) return oauthError("invalid_grant", "PKCE check failed.");
    const res = f.get("resource");
    if (res && res !== rec.res) return oauthError("invalid_target", "Unknown resource.");
    return jsonRes(await issue(c, rec.email, rec.cid, rec.scp, secret));
  }

  if (grant === "refresh_token") {
    const rt = String(f.get("refresh_token") ?? "");
    const key = `rt:${sha256(rt)}`;
    const rec = await c.store.get<{ email: string; cid: string; scp: string }>(key);
    if (!rec || rec.cid !== cid) return oauthError("invalid_grant", "The refresh token is unknown or expired.");
    await c.store.del(key); // rotate
    return jsonRes(await issue(c, rec.email, rec.cid, rec.scp, secret));
  }
  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
}

/** Routes /oauth/register, /oauth/authorize and /oauth/token. Mount at app/oauth/[...kit]/route.ts for GET, POST and OPTIONS. */
export async function handleOAuth(req: Request, c: OAuthConfig): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization" } });
  try {
    if (path.endsWith("/oauth/register") && req.method === "POST") {
      const r = await registerClient(c.store, await req.json().catch(() => null));
      if ("error" in r) return oauthError("invalid_redirect_uri", r.error);
      return jsonRes({ client_id: r.client.clientId, client_name: r.client.name, redirect_uris: r.client.redirectUris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }, 201);
    }
    if (path.endsWith("/oauth/authorize") && (req.method === "GET" || req.method === "POST")) return await authorize(req, c);
    if (path.endsWith("/oauth/token") && req.method === "POST") return await token(req, c);
  } catch (e) {
    console.error("[agent-kit oauth]", e);
    return oauthError("server_error", "Something went wrong.", 500);
  }
  return oauthError("invalid_request", "Unknown OAuth endpoint.", 404);
}
