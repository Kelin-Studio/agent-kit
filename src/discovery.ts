import type { BrandConfig } from "./config";
import { hintsFor, type ToolDef } from "./tool";

/* Everything a crawling agent or a registry reads about the server, generated from the same tool list the server
   serves, so the files never drift from the code. Server cards, llms.txt and agents.md are optional hints (research,
   8 Dec 2026): cheap to publish, never relied on for discovery. */

export interface DiscoveryOptions {
  brand: BrandConfig;
  tools: Pick<ToolDef, "name" | "title" | "description" | "kind" | "auth">[];
  /** True when the server offers OAuth for any tool. */
  oauth?: boolean;
}

const sentence = (s: string) => s.split(/(?<=\.)\s/)[0];

export function serverCard({ brand: b, tools, oauth }: DiscoveryOptions) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json",
    serverInfo: { name: b.serverName, title: b.name, version: b.serverVersion },
    description: b.description,
    documentationUrl: b.repoUrl ?? `${b.siteUrl}/agents`,
    transport: { type: "streamable-http", endpoint: b.mcpUrl },
    authentication: { required: false, lazy: !!oauth },
    privacyPolicyUrl: b.privacyUrl,
    termsOfServiceUrl: b.termsUrl,
    capabilities: { tools: { listChanged: false } },
    tools: tools.map((t) => ({ name: t.name, title: t.title, ...hintsFor(t as ToolDef) })),
  };
}

export function mcpJson({ brand: b }: DiscoveryOptions) {
  const key = b.serverName.split("/")[0].split(".").reverse().join("-") || "server";
  return { mcpServers: { [key]: { type: "streamable-http", url: b.mcpUrl } } };
}

/** Block to append to a site's llms.txt. */
export function llmsBlock({ brand: b, tools }: DiscoveryOptions): string {
  return [
    "## For AI agents",
    "",
    `- MCP server (Streamable HTTP, public tools need no sign-in): ${b.mcpUrl}`,
    `- Page for people and agents: ${b.siteUrl}/agents`,
    `- Instructions for agents: ${b.siteUrl}/agents.md`,
    `- Privacy policy: ${b.privacyUrl}`,
    `- AI agents and your data: ${b.agentsDataUrl}`,
    "",
    "Tools:",
    ...tools.map((t) => `- ${t.name}: ${sentence(t.description)}`),
    "",
  ].join("\n");
}

export function agentsMd({ brand: b, tools, oauth }: DiscoveryOptions): string {
  const writes = tools.filter((t) => t.kind === "write" || t.kind === "destructive");
  return [
    `# ${b.name} for AI agents`,
    "",
    b.description,
    "",
    `Remote MCP server, Streamable HTTP: ${b.mcpUrl}`,
    oauth ? "Public tools need no sign-in. Tools that act on a person's own data ask for an email and a one-time code (OAuth 2.1)." : "No sign-in.",
    "",
    "## Tools",
    "",
    ...tools.map((t) => `- \`${t.name}\` (${t.kind}): ${sentence(t.description)}`),
    "",
    "## Rules",
    "",
    "- Show the person what will be shared and done before any write. Prepare tools return a summary, the privacy notice and a confirm token; write tools need that token and `user_confirmed: true`, set only after the person agrees.",
    writes.length ? `- Tools that change something: ${writes.map((t) => `\`${t.name}\``).join(", ")}.` : "",
    "- Never ask for passwords, card numbers or government ID numbers. None are needed.",
    `- Every reply carries the privacy notice and the contact details. Privacy policy: ${b.privacyUrl}. AI agents and your data: ${b.agentsDataUrl}.`,
    b.repoUrl ? `\nCode and setup: ${b.repoUrl}` : "",
    "",
  ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n");
}

/** Registry manifest for registry.modelcontextprotocol.io (server.json). */
export function serverJson({ brand: b }: DiscoveryOptions) {
  return {
    $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    name: b.serverName,
    title: b.name,
    description: b.description.slice(0, 100),
    version: b.serverVersion,
    websiteUrl: b.siteUrl,
    ...(b.repoUrl ? { repository: { url: b.repoUrl, source: "github" } } : {}),
    remotes: [{ type: "streamable-http", url: b.mcpUrl }],
  };
}

/** Machine hints for every page: a Link header value and a JSON-LD object. Put the JSON-LD in a script tag in the layout. */
export function linkHeader({ brand: b }: DiscoveryOptions): string {
  return [
    `<${b.siteUrl}/.well-known/mcp/server-card.json>; rel="mcp-server-card"`,
    `<${b.siteUrl}/llms.txt>; rel="describedby"; type="text/plain"`,
    `<${b.siteUrl}/agents>; rel="service-doc"`,
  ].join(", ");
}

export function jsonLdHint({ brand: b, tools }: DiscoveryOptions) {
  return {
    "@context": "https://schema.org",
    "@type": "WebAPI",
    name: `${b.name} MCP server`,
    description: b.description,
    url: b.mcpUrl,
    documentation: `${b.siteUrl}/agents`,
    provider: { "@type": "Organization", name: b.entity, url: b.siteUrl },
    potentialAction: tools.filter((t) => t.kind === "write").map((t) => ({ "@type": "Action", name: t.title })),
  };
}
