/* Brand configuration shared by every module in the kit. One object per brand site. */

export interface BrandContact {
  phone?: string;
  /** Always-on emergency or hotline number, if the brand has one. */
  hotline?: string;
  email?: string;
  whatsapp?: string;
  address?: string;
  /** Plain-language opening hours, one string per line. */
  hours?: string[];
  /** Public contact page. */
  url: string;
}

export interface BrandConfig {
  /** Display name, for example "EAC Painting". */
  name: string;
  /** Legal entity that receives the data, for example "EAC Painting Pte Ltd". */
  entity: string;
  /** Site origin without a trailing slash, for example "https://www.eacpainting.com". */
  siteUrl: string;
  /** Reverse-DNS server name, for example "com.eacpainting/mcp". */
  serverName: string;
  serverVersion: string;
  /** Full URL of the MCP endpoint. */
  mcpUrl: string;
  /** One or two sentences that tell a model what the server is for and how to use it. */
  instructions: string;
  /** One-line description for server cards and registries. */
  description: string;
  privacyUrl: string;
  termsUrl: string;
  /** The "AI agents and your data" page. */
  agentsDataUrl: string;
  /** Public repo that holds the source. */
  repoUrl?: string;
  contact: BrandContact;
  /** Address people write to about their data. Never a person's own mailbox. */
  dpoEmail?: string;
  /** How long booking data is kept, in words. Shown in the privacy notice. */
  retention: string;
  /** Names of the services that process data for the brand (Onehub, Resend, WhatsApp via ChatFairy). */
  processors: string[];
  /** HMAC secret for confirm tokens and OAuth tokens. Read lazily so a missing env fails one call, not the build. */
  secret: () => string | undefined;
}
