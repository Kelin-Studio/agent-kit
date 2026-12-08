import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { z } from "zod";
import type { BrandConfig } from "./config";
import { clientIp, hit } from "./limits";
import { MCP_APP_MIME, type UiResource } from "./ui";
import {
  ToolError, errorReply, hintsFor, okReply, outputShape,
  type AuthInfo, type ToolContext, type ToolDef,
} from "./tool";

/* createAgentHandler turns a brand config and a list of tools into the four HTTP handlers for one MCP route.
   It uses the official MCP SDK, stateless (no session, JSON replies, one transport per request), so it runs on
   Vercel functions and Cloudflare Workers. Public tools need no sign-in. A tool with auth: "user" gets a real
   401 with WWW-Authenticate only when it is called (lazy authentication), so browsing never asks for a login. */

export interface AuthProvider {
  /** Returns the signed-in person for this request, or null when there is no valid bearer token. */
  authenticate(req: Request): Promise<AuthInfo | null>;
  /** Value for the WWW-Authenticate header of the 401. */
  challenge(): string;
}

export interface AgentHandlerOptions {
  brand: BrandConfig;
  tools: ToolDef<any, any>[];
  resources?: UiResource[];
  auth?: AuthProvider;
  /** Calls a minute allowed per address across the whole route. Default 300. */
  routeLimit?: number;
}

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, accept, authorization, mcp-session-id, mcp-protocol-version",
  "access-control-expose-headers": "mcp-protocol-version, retry-after, www-authenticate",
  "access-control-max-age": "86400",
};
const BASE = { ...CORS, "cache-control": "no-store", "x-robots-tag": "noindex" };

const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", id: null, error: { code, message } });
const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...BASE, "content-type": "application/json", ...extra } });

function buildServer(o: AgentHandlerOptions, ctx: ToolContext): McpServer {
  const { brand } = o;
  const server = new McpServer(
    { name: brand.serverName, title: brand.name, version: brand.serverVersion, websiteUrl: brand.siteUrl },
    { instructions: brand.instructions },
  );
  for (const t of o.tools) {
    const meta = t.ui ? { ui: { resourceUri: t.ui.resourceUri }, "ui/resourceUri": t.ui.resourceUri } : undefined;
    server.registerTool(
      t.name,
      {
        title: t.title,
        description: t.description,
        inputSchema: t.input,
        outputSchema: outputShape(t),
        annotations: { title: t.title, ...hintsFor(t) },
        ...(meta ? { _meta: meta } : {}),
      },
      async (args: z.infer<z.ZodObject<any>>) => {
        const lim = t.limit ?? (t.kind === "read" ? { max: 60, windowMs: 60_000 } : { max: 10, windowMs: 3_600_000 });
        const gate = hit(`tool:${t.name}:${ctx.ip}`, lim.max, lim.windowMs);
        if (!gate.ok) return errorReply(brand, `Too many calls to ${t.name} from this address. Try again in ${Math.ceil(gate.retryAfter / 60)} minute(s).`) as never;
        try {
          return okReply(brand, await t.run(args, ctx)) as never;
        } catch (e) {
          if (e instanceof ToolError) return errorReply(brand, e.message, e.data) as never;
          console.error(`[${brand.serverName}] tool ${t.name}`, e);
          return errorReply(brand, "That tool failed on our side. Try again in a moment, or use the contact details.") as never;
        }
      },
    );
  }
  for (const r of o.resources ?? []) {
    server.registerResource(r.name, r.uri, { mimeType: MCP_APP_MIME }, async () => ({
      contents: [{ uri: r.uri, mimeType: MCP_APP_MIME, text: r.html }],
    }));
  }
  return server;
}

function calledTools(parsed: unknown): string[] {
  const msgs = Array.isArray(parsed) ? parsed : [parsed];
  const names: string[] = [];
  for (const m of msgs) {
    if (m && typeof m === "object" && (m as { method?: string }).method === "tools/call") {
      const n = (m as { params?: { name?: unknown } }).params?.name;
      if (typeof n === "string") names.push(n);
    }
  }
  return names;
}

export function createAgentHandler(o: AgentHandlerOptions) {
  const needsUser = new Set(o.tools.filter((t) => t.auth === "user").map((t) => t.name));

  async function POST(req: Request): Promise<Response> {
    const ip = clientIp(req.headers);
    const gate = hit(`http:${ip}`, o.routeLimit ?? 300, 60_000);
    if (!gate.ok) return json(rpcError(-32000, `Too many requests. Try again in ${gate.retryAfter} seconds.`), 429, { "retry-after": String(gate.retryAfter) });

    let parsed: unknown;
    try {
      parsed = await req.json();
    } catch {
      return json(rpcError(-32700, "The request body is not valid JSON."), 400);
    }

    const auth = o.auth ? await o.auth.authenticate(req) : null;
    if (o.auth && !auth && calledTools(parsed).some((n) => needsUser.has(n))) {
      return json(rpcError(-32001, "Sign in to use this tool."), 401, { "www-authenticate": o.auth.challenge() });
    }

    // The SDK insists on both Accept types; some simple clients send only one, so state them.
    const headers = new Headers(req.headers);
    headers.set("accept", "application/json, text/event-stream");
    headers.set("content-type", "application/json");
    const forwarded = new Request(req.url, { method: "POST", headers, body: JSON.stringify(parsed) });

    const ctx: ToolContext = { brand: o.brand, ip, client: (req.headers.get("user-agent") ?? "").slice(0, 80), auth };
    const server = buildServer(o, ctx);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      const res = await transport.handleRequest(forwarded, {
        parsedBody: parsed,
        ...(auth ? { authInfo: { token: "", clientId: auth.clientId ?? "", scopes: auth.scopes ?? [], extra: { email: auth.email } } } : {}),
      });
      const out = new Headers(res.headers);
      for (const [k, v] of Object.entries(BASE)) out.set(k, v);
      return new Response(res.body, { status: res.status, headers: out });
    } finally {
      void server.close().catch(() => {});
    }
  }

  const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
  const notAllowed = () =>
    json(rpcError(-32600, `This MCP server is stateless: send JSON-RPC over POST. Server card: ${o.brand.siteUrl}/.well-known/mcp/server-card.json`), 405, { allow: "POST, OPTIONS" });

  return { POST, OPTIONS, GET: notAllowed, DELETE: notAllowed };
}
