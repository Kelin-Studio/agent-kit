import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authServerMetadata, createAuthProvider, handleOAuth, protectedResourceMetadata, type OAuthConfig } from "../src/oauth";
import { MemoryStore } from "../src/oauth/store";
import { cimdUrlOk, loadClient, redirectMatches, redirectUriOk } from "../src/oauth/clients";
import { pkceOk, sha256 } from "../src/oauth/tokens";
import { brand } from "./fixture";

const sent: { email: string; code: string }[] = [];
const cfg = (): OAuthConfig => ({ brand, store: new MemoryStore(), sendCode: async (email, code) => void sent.push({ email, code }) });
const verifier = "a".repeat(43) + "B1-._~";
const challenge = createHash("sha256").update(verifier).digest("base64url");
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

const form = (o: Record<string, string>) => new URLSearchParams(o);
const post = (path: string, body: URLSearchParams) => new Request(`https://example.test${path}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "1.1.1.1" }, body });
const blobOf = (html: string) => /name="blob" value="([^"]+)"/.exec(html)![1].replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(+d));

describe("metadata", () => {
  it("advertises RFC 9728 and 8414 fields Claude and ChatGPT need", () => {
    const c = cfg();
    expect(protectedResourceMetadata(c)).toMatchObject({ resource: brand.mcpUrl, authorization_servers: [brand.siteUrl] });
    expect(authServerMetadata(c)).toMatchObject({
      code_challenge_methods_supported: ["S256"], client_id_metadata_document_supported: true,
      token_endpoint_auth_methods_supported: ["none"], registration_endpoint: `${brand.siteUrl}/oauth/register`,
    });
  });
  it("401 challenge points at the resource metadata", () => {
    expect(createAuthProvider(cfg()).challenge()).toContain(`resource_metadata="${brand.siteUrl}/.well-known/oauth-protected-resource"`);
  });
});

describe("clients", () => {
  it("redirect rules", () => {
    expect(redirectUriOk(REDIRECT)).toBe(true);
    expect(redirectUriOk("http://127.0.0.1:5555/cb")).toBe(true);
    expect(redirectUriOk("http://evil.test/cb")).toBe(false);
    expect(redirectUriOk("javascript:alert(1)")).toBe(false);
    expect(redirectMatches(["http://127.0.0.1:1/cb"], "http://127.0.0.1:9999/cb")).toBe(true);
    expect(redirectMatches([REDIRECT], "https://claude.ai/other")).toBe(false);
  });
  it("CIMD url guard blocks internal hosts", () => {
    expect(cimdUrlOk("https://chatgpt.com/oauth/client.json")).toBe(true);
    for (const u of ["http://x.test/a.json", "https://localhost/a", "https://10.0.0.1/a", "https://x.test/", "https://x.test:8443/a", "https://a.internal/x"]) expect(cimdUrlOk(u)).toBe(false);
  });
  it("loads a CIMD document only when client_id matches its own URL", async () => {
    const url = "https://app.test/client.json";
    const good = (async () => new Response(JSON.stringify({ client_id: url, client_name: "App", redirect_uris: [REDIRECT] }))) as typeof fetch;
    const liar = (async () => new Response(JSON.stringify({ client_id: "https://other.test/x", redirect_uris: [REDIRECT] }))) as typeof fetch;
    expect((await loadClient(new MemoryStore(), url, good))?.name).toBe("App");
    expect(await loadClient(new MemoryStore(), url, liar)).toBeNull();
  });
});

describe("pkce", () => {
  it("S256 only", () => {
    expect(pkceOk(verifier, challenge)).toBe(true);
    expect(pkceOk(verifier, sha256("x"))).toBe(false);
    expect(pkceOk("short", challenge)).toBe(false);
  });
});

describe("full flow: register, authorize by email code, token, refresh", () => {
  it("works end to end and enforces PKCE, one-time codes and rotation", async () => {
    const c = cfg();
    const reg = await handleOAuth(new Request("https://example.test/oauth/register", { method: "POST", body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: "Claude" }) }), c);
    expect(reg.status).toBe(201);
    const { client_id } = await reg.json();

    const qs = new URLSearchParams({ response_type: "code", client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "xyz", resource: brand.mcpUrl });
    const page1 = await handleOAuth(new Request(`https://example.test/oauth/authorize?${qs}`), c);
    const html1 = await page1.text();
    expect(page1.status).toBe(200);
    expect(html1).toContain("Claude");
    expect(html1).toContain("claude.ai");

    const page2 = await handleOAuth(post("/oauth/authorize", form({ blob: blobOf(html1), action: "send", email: "Ann@Example.com" })), c);
    const html2 = await page2.text();
    const mail = sent.at(-1)!;
    expect(mail.email).toBe("ann@example.com");
    expect(mail.code).toMatch(/^\d{6}$/);

    const wrong = await handleOAuth(post("/oauth/authorize", form({ blob: blobOf(html2), action: "verify", code: "000000" === mail.code ? "111111" : "000000" })), c);
    expect(wrong.status).toBe(400);

    const redirect = await handleOAuth(post("/oauth/authorize", form({ blob: blobOf(html2), action: "verify", code: mail.code })), c);
    expect(redirect.status).toBe(302);
    const to = new URL(redirect.headers.get("location")!);
    expect(to.origin + to.pathname).toBe(REDIRECT);
    expect(to.searchParams.get("state")).toBe("xyz");
    const code = to.searchParams.get("code")!;

    const bad = await handleOAuth(post("/oauth/token", form({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: "x".repeat(50) })), c);
    expect(bad.status).toBe(400);
    // the failed try burned the code
    const again = await handleOAuth(post("/oauth/token", form({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier })), c);
    expect(again.status).toBe(400);

    // a fresh code for the happy path
    const html3 = await (await handleOAuth(new Request(`https://example.test/oauth/authorize?${qs}`), c)).text();
    const html4 = await (await handleOAuth(post("/oauth/authorize", form({ blob: blobOf(html3), action: "send", email: "ann@example.com" })), c)).text();
    const red2 = await handleOAuth(post("/oauth/authorize", form({ blob: blobOf(html4), action: "verify", code: sent.at(-1)!.code })), c);
    const code2 = new URL(red2.headers.get("location")!).searchParams.get("code")!;
    const tok = await handleOAuth(post("/oauth/token", form({ grant_type: "authorization_code", code: code2, client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource: brand.mcpUrl })), c);
    expect(tok.status).toBe(200);
    const t = await tok.json();
    expect(t.token_type).toBe("Bearer");

    const who = await createAuthProvider(c).authenticate(new Request(brand.mcpUrl, { headers: { authorization: `Bearer ${t.access_token}` } }));
    expect(who?.email).toBe("ann@example.com");
    expect(await createAuthProvider(c).authenticate(new Request(brand.mcpUrl, { headers: { authorization: `Bearer ${t.access_token}x` } }))).toBeNull();

    const r1 = await handleOAuth(post("/oauth/token", form({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id })), c);
    expect(r1.status).toBe(200);
    const r2 = await handleOAuth(post("/oauth/token", form({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id })), c);
    expect(r2.status).toBe(400); // rotated: the old one is dead
  });
  it("refuses authorize without PKCE S256 and with unregistered redirect", async () => {
    const c = cfg();
    const reg = await (await handleOAuth(new Request("https://example.test/oauth/register", { method: "POST", body: JSON.stringify({ redirect_uris: [REDIRECT] }) }), c)).json();
    const base = { response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256" };
    const noPkce = await handleOAuth(new Request(`https://example.test/oauth/authorize?${new URLSearchParams({ ...base, code_challenge_method: "plain" })}`), c);
    expect(noPkce.status).toBe(400);
    const badRedirect = await handleOAuth(new Request(`https://example.test/oauth/authorize?${new URLSearchParams({ ...base, redirect_uri: "https://evil.test/cb" })}`), c);
    expect(badRedirect.status).toBe(400);
  });
});
