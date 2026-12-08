import { describe, expect, it } from "vitest";
import { z } from "zod";
import { agentsMd, jsonLdHint, linkHeader, llmsBlock, mcpJson, serverCard, serverJson } from "../src/discovery";
import { defineTool } from "../src/tool";
import { brand } from "./fixture";

const tools = [
  defineTool({ name: "get_x", title: "Get X", description: "Reads x. More detail here.", kind: "read", input: {}, output: { a: z.string() }, run: () => ({ data: { a: "" } }) }),
  defineTool({ name: "book_x", title: "Book X", description: "Books x.", kind: "write", input: {}, output: { a: z.string() }, run: () => ({ data: { a: "" } }) }),
];
const o = { brand, tools, oauth: true };

describe("discovery", () => {
  it("server card lists tools with hints and the policy urls", () => {
    const c = serverCard(o);
    expect(c.transport.endpoint).toBe(brand.mcpUrl);
    expect(c.tools.find((t) => t.name === "book_x")?.readOnlyHint).toBe(false);
    expect(c.privacyPolicyUrl).toBe(brand.privacyUrl);
  });
  it("llms block and agents.md mention every tool, the privacy pages and no dashes", () => {
    for (const s of [llmsBlock(o), agentsMd(o)]) {
      expect(s).toContain("get_x");
      expect(s).toContain("book_x");
      expect(s).toContain(brand.privacyUrl);
      expect(s).not.toMatch(/[–—]/);
    }
    expect(agentsMd(o)).toContain("user_confirmed");
  });
  it("registry manifest, mcp.json, link header and json-ld", () => {
    expect(serverJson(o).remotes[0].url).toBe(brand.mcpUrl);
    expect(serverJson(o).description.length).toBeLessThanOrEqual(100);
    expect(Object.values(mcpJson(o).mcpServers)[0].url).toBe(brand.mcpUrl);
    expect(linkHeader(o)).toContain("server-card.json");
    expect(jsonLdHint(o)["@type"]).toBe("WebAPI");
  });
});
