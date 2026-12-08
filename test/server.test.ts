import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ToolError, defineTool } from "../src/tool";
import { createAgentHandler } from "../src/server";
import { cardResource } from "../src/ui";
import { prepareConsent, requireConsent } from "../src/consent";
import { brand } from "./fixture";

const echo = defineTool({
  name: "echo", title: "Echo", description: "Returns what it is given.", kind: "read",
  input: { word: z.string() }, output: { said: z.string() },
  run: ({ word }) => ({ data: { said: word }, text: `You said ${word}.` }),
});
const boom = defineTool({
  name: "boom", title: "Boom", description: "Always fails.", kind: "read", input: {}, output: {},
  run: () => { throw new ToolError("Slot taken.", { next: ["10:00"] }); },
});
const secret = defineTool({
  name: "mine", title: "Mine", description: "Needs sign-in.", kind: "read", auth: "user", input: {}, output: { who: z.string() },
  run: (_a, ctx) => ({ data: { who: ctx.auth?.email ?? "nobody" } }),
});
const prep = defineTool({
  name: "prepare_it", title: "Prepare", description: "Dry run.", kind: "prepare", input: { n: z.string() }, output: { confirm_token: z.string() },
  run: ({ n }) => ({ data: { confirm_token: prepareConsent(brand, { action: "it", data: { n }, summary: "x", shared: { n }, purpose: "do it", confirmTool: "do_it" }).confirm_token } }),
});
const doIt = defineTool({
  name: "do_it", title: "Do it", description: "Writes.", kind: "write", input: { n: z.string(), confirm_token: z.string().optional(), user_confirmed: z.boolean().optional() }, output: { done: z.boolean() },
  run: (a) => {
    const no = requireConsent(brand, a, "it", { n: a.n });
    if (no) throw new ToolError(no);
    return { data: { done: true } };
  },
});

const h = createAgentHandler({
  brand, tools: [echo, boom, secret, prep, doIt],
  resources: [cardResource("ui://test/card", "Test Brand", { accent: "#123456" })],
  auth: {
    authenticate: async (r) => (r.headers.get("authorization") === "Bearer good" ? { email: "a@b.co" } : null),
    challenge: () => 'Bearer resource_metadata="https://example.test/.well-known/oauth-protected-resource"',
  },
});

let n = 0;
const rpc = async (method: string, params: unknown = {}, headers: Record<string, string> = {}) => {
  const res = await h.POST(new Request(brand.mcpUrl, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": `9.9.9.${++n % 250}`, ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
  return { res, body: res.status === 202 ? null : await res.json() };
};
const call = (name: string, args: unknown, headers?: Record<string, string>) => rpc("tools/call", { name, arguments: args }, headers);

describe("agent handler", () => {
  it("initialize returns the brand and instructions", async () => {
    const { body } = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    expect(body.result.serverInfo.name).toBe("test.example/mcp");
    expect(body.result.instructions).toBe("Test server.");
  });
  it("tools/list: title and four hints on every tool, outputSchema with privacy and contact", async () => {
    const { body } = await rpc("tools/list");
    for (const t of body.result.tools) {
      expect(t.title).toBeTruthy();
      for (const k of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"]) expect(typeof t.annotations[k]).toBe("boolean");
      expect(t.outputSchema.properties.privacy).toBeTruthy();
      expect(t.outputSchema.properties.contact).toBeTruthy();
    }
    const by = Object.fromEntries(body.result.tools.map((t: any) => [t.name, t.annotations]));
    expect(by.echo.readOnlyHint).toBe(true);
    expect(by.do_it.readOnlyHint).toBe(false);
    expect(by.do_it.destructiveHint).toBe(false);
  });
  it("reply carries structuredContent, text, privacy and contact", async () => {
    const { body } = await call("echo", { word: "hi" });
    expect(body.result.structuredContent.said).toBe("hi");
    expect(body.result.structuredContent.privacy.policy_url).toBe("https://example.test/privacy");
    expect(body.result.structuredContent.contact.phone).toBe("+65 6000 0000");
    const text = body.result.content[0].text;
    expect(text).toContain("You said hi.");
    expect(text).toContain("https://example.test/privacy");
    expect(text).toContain("+65 6000 0000");
  });
  it("ToolError becomes isError with contact lines", async () => {
    const { body } = await call("boom", {});
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0].text).toContain("Slot taken.");
    expect(body.result.content[0].text).toContain("hello@example.test");
  });
  it("lazy auth: 401 only for the protected tool", async () => {
    expect((await call("echo", { word: "x" })).res.status).toBe(200);
    const denied = await call("mine", {});
    expect(denied.res.status).toBe(401);
    expect(denied.res.headers.get("www-authenticate")).toContain("resource_metadata=");
    const ok = await call("mine", {}, { authorization: "Bearer good" });
    expect(ok.body.result.structuredContent.who).toBe("a@b.co");
  });
  it("write needs the prepare token and user_confirmed", async () => {
    const p = await call("prepare_it", { n: "a" });
    const token = p.body.result.structuredContent.confirm_token;
    expect((await call("do_it", { n: "a" })).body.result.isError).toBe(true);
    expect((await call("do_it", { n: "a", confirm_token: token })).body.result.isError).toBe(true);
    expect((await call("do_it", { n: "b", confirm_token: token, user_confirmed: true })).body.result.isError).toBe(true);
    const done = await call("do_it", { n: "a", confirm_token: token, user_confirmed: true });
    expect(done.body.result.structuredContent.done).toBe(true);
  });
  it("serves the card resource", async () => {
    const list = await rpc("resources/list");
    expect(list.body.result.resources[0].uri).toBe("ui://test/card");
    const r = await rpc("resources/read", { uri: "ui://test/card" });
    expect(r.body.result.contents[0].mimeType).toBe("text/html;profile=mcp-app");
    expect(r.body.result.contents[0].text).toContain("ui/initialize");
  });
  it("bad json is 400, GET is 405, OPTIONS is 204", async () => {
    expect((await h.POST(new Request(brand.mcpUrl, { method: "POST", body: "{" }))).status).toBe(400);
    expect(h.GET().status).toBe(405);
    expect(h.OPTIONS().status).toBe(204);
  });
  it("defineTool refuses dashes in descriptions", () => {
    expect(() => defineTool({ ...echo, description: "A — B" })).toThrow();
  });
});
