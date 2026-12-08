import type { KitStore } from "./store";
import { randomToken } from "./tokens";

/* Client identity. Two ways in, as the MCP authorization spec asks (2026-07-28 prefers CIMD, DCR still works):
   - CIMD: the client_id is an https URL; we fetch the JSON document there and trust only what it says about itself.
   - DCR (RFC 7591): the client posts its redirect URIs to /oauth/register and gets a client_id back.
   Redirect URIs must be https, or http on a loopback address (desktop clients use any port). */

export interface OAuthClient {
  clientId: string;
  name: string;
  redirectUris: string[];
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function redirectUriOk(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname));
}

/** Loopback redirect URIs may differ in port from the registered one (RFC 8252). */
export function redirectMatches(registered: string[], asked: string): boolean {
  if (registered.includes(asked)) return true;
  try {
    const a = new URL(asked);
    if (a.protocol !== "http:" || !LOOPBACK.has(a.hostname)) return false;
    return registered.some((r) => {
      const u = new URL(r);
      return u.protocol === "http:" && u.hostname === a.hostname && u.pathname === a.pathname;
    });
  } catch {
    return false;
  }
}

export async function registerClient(store: KitStore, body: unknown): Promise<{ client: OAuthClient } | { error: string }> {
  const b = (body && typeof body === "object" ? body : {}) as { redirect_uris?: unknown; client_name?: unknown };
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((x): x is string => typeof x === "string") : [];
  if (!uris.length || uris.length > 10 || !uris.every(redirectUriOk)) return { error: "redirect_uris must be 1 to 10 https URLs, or http loopback URLs." };
  const client: OAuthClient = { clientId: `dcr_${randomToken(16)}`, name: typeof b.client_name === "string" ? b.client_name.slice(0, 80) : "An AI app", redirectUris: uris };
  await store.put(`client:${client.clientId}`, client, 90 * 86400);
  return { client };
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i;

export function cimdUrlOk(id: string): boolean {
  let u: URL;
  try {
    u = new URL(id);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.hash || u.pathname === "/" || u.port) return false;
  if (PRIVATE_HOST.test(u.hostname) || /^[\d.]+$/.test(u.hostname) || u.hostname.includes(":") || u.hostname.startsWith("[")) return false;
  return true;
}

export async function loadClient(store: KitStore, clientId: string, fetchImpl: typeof fetch = fetch): Promise<OAuthClient | null> {
  if (clientId.startsWith("dcr_")) return store.get<OAuthClient>(`client:${clientId}`);
  if (!cimdUrlOk(clientId)) return null;
  const cached = await store.get<OAuthClient>(`cimd:${clientId}`);
  if (cached) return cached;
  try {
    const res = await fetchImpl(clientId, { redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 10_000) return null;
    const doc = JSON.parse(text) as { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown };
    if (doc.client_id !== clientId || !Array.isArray(doc.redirect_uris)) return null;
    const uris = doc.redirect_uris.filter((x): x is string => typeof x === "string");
    if (!uris.length || !uris.every(redirectUriOk)) return null;
    const client: OAuthClient = { clientId, name: typeof doc.client_name === "string" ? doc.client_name.slice(0, 80) : new URL(clientId).hostname, redirectUris: uris };
    await store.put(`cimd:${clientId}`, client, 3600);
    return client;
  } catch {
    return null;
  }
}
