import type { BrandConfig } from "../src/config";

export const brand: BrandConfig = {
  name: "Test Brand",
  entity: "Test Brand Pte Ltd",
  siteUrl: "https://example.test",
  serverName: "test.example/mcp",
  serverVersion: "1.0.0",
  mcpUrl: "https://example.test/api/mcp",
  instructions: "Test server.",
  description: "A test brand for the agent kit.",
  privacyUrl: "https://example.test/privacy",
  termsUrl: "https://example.test/terms",
  agentsDataUrl: "https://example.test/privacy#ai-agents",
  repoUrl: "https://github.com/Kelin-Studio/test-mcp",
  contact: { phone: "+65 6000 0000", email: "hello@example.test", url: "https://example.test/contact", hours: ["Mon to Fri 9 to 6"] },
  dpoEmail: "privacy@example.test",
  retention: "2 years after your last booking",
  processors: ["Onehub", "Resend"],
  secret: () => "test-secret-test-secret-test-secret",
};
