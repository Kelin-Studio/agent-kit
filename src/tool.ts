import { z } from "zod";
import type { BrandConfig } from "./config";
import { privacyBlock, privacyLines } from "./privacy";
import { contactBlock, contactLines } from "./contact";

/* defineTool: one place that decides how every tool looks to a model.
   - title and all four hints are always set, from `kind`, never left to a default;
   - the reply always carries structuredContent (typed by outputSchema) plus text, so clients without structured
     support still read everything;
   - every reply, errors included, carries the brand's privacy block and contact block. */

export type ToolKind = "read" | "prepare" | "write" | "destructive";

export interface AuthInfo {
  /** Verified email of the signed-in person. */
  email: string;
  clientId?: string;
  scopes?: string[];
}

export interface ToolContext {
  brand: BrandConfig;
  ip: string;
  /** User-agent of the calling client, trimmed. */
  client: string;
  auth: AuthInfo | null;
}

export interface ToolOutput<D> {
  data: D;
  /** Human-readable answer. Default is the data as JSON. */
  text?: string;
  /** Links the client may show as buttons (checkout, confirmation page). */
  links?: { uri: string; name: string; description?: string }[];
}

/** Throw or return this for an expected failure: wrong input, slot taken, not allowed. Shown to the model as an error. */
export class ToolError extends Error {
  constructor(message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

export const HINTS: Record<ToolKind, { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean }> = {
  read: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  prepare: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  write: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  destructive: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface ToolDef<I extends z.ZodRawShape = any, O extends z.ZodRawShape = any> {
  name: string;
  title: string;
  description: string;
  kind: ToolKind;
  input: I;
  output: O;
  /** "user": the caller must be signed in (lazy auth: a real 401 only when this tool is called). Default "none". */
  auth?: "none" | "user";
  /** Per-address cap on this tool. Default 60 a minute for reads, 10 an hour for the rest. */
  limit?: { max: number; windowMs: number };
  /** Override one hint, for example openWorldHint on a read that fetches a third party. */
  hints?: Partial<(typeof HINTS)["read"]>;
  /** An MCP Apps card (ui:// resource) that shows this tool's result. The text reply stays complete. */
  ui?: { resourceUri: string };
  run: (args: z.infer<z.ZodObject<I>>, ctx: ToolContext) => Promise<ToolOutput<z.infer<z.ZodObject<O>>>> | ToolOutput<z.infer<z.ZodObject<O>>>;
}

export const privacySchema = z.object({
  notice: z.string(),
  policy_url: z.string(),
  agents_data_url: z.string(),
  data_controller: z.string(),
  retention: z.string(),
  contact_for_data: z.string(),
});
export const contactSchema = z.object({
  phone: z.string().optional(),
  hotline: z.string().optional(),
  email: z.string().optional(),
  whatsapp: z.string().optional(),
  hours: z.array(z.string()).optional(),
  url: z.string(),
});

export function defineTool<I extends z.ZodRawShape, O extends z.ZodRawShape>(def: ToolDef<I, O>): ToolDef<I, O> {
  if (!def.title) throw new Error(`Tool ${def.name} needs a title.`);
  if (/\s[-–—]\s|[–—]/.test(def.description)) throw new Error(`Tool ${def.name}: no dashes in descriptions.`);
  return def;
}

export const hintsFor = (t: ToolDef) => ({ ...HINTS[t.kind], ...t.hints });

export function outputShape(t: ToolDef): z.ZodRawShape {
  return { ...t.output, privacy: privacySchema, contact: contactSchema };
}

export function footer(b: BrandConfig): string {
  return `${contactLines(b)}\n${privacyLines(b)}`;
}

export interface Reply {
  content: ({ type: "text"; text: string } | { type: "resource_link"; uri: string; name: string; description?: string })[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export function okReply(b: BrandConfig, out: ToolOutput<Record<string, unknown>>): Reply {
  const data = { ...out.data, privacy: privacyBlock(b), contact: contactBlock(b) };
  const text = `${out.text ?? JSON.stringify(out.data, null, 2)}\n\n${footer(b)}`;
  return {
    content: [{ type: "text", text }, ...(out.links ?? []).map((l) => ({ type: "resource_link" as const, ...l }))],
    structuredContent: data,
  };
}

export function errorReply(b: BrandConfig, message: string, extra: Record<string, unknown> = {}): Reply {
  const lines = [message, ...Object.entries(extra).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)];
  return { content: [{ type: "text", text: `${lines.join("\n")}\n\n${footer(b)}` }], isError: true };
}
