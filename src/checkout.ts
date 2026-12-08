import { z } from "zod";
import type { BrandConfig } from "./config";
import { ToolError, defineTool, type ToolDef } from "./tool";

/* Stripe Checkout Session from an MCP tool. The agent never touches money: the tool returns a Stripe-hosted URL, the
   person opens it and pays, and get_payment_status reads the result. No agent payment rail works for a Singapore
   Stripe account yet (research, 8 Dec 2026), and Anthropic and OpenAI both want a human on the payment step.
   Use a restricted key with only Checkout Sessions write and read (rk_live_...), never the secret key.
   Talks to Stripe over plain fetch, so there is no SDK to vendor. */

const STRIPE = "https://api.stripe.com/v1";

export interface CheckoutItem {
  name: string;
  /** Price in cents of the currency, a whole number. */
  amountCents: number;
  quantity?: number;
  description?: string;
}

export interface CheckoutInput {
  key: string;
  items: CheckoutItem[];
  currency?: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  metadata?: Record<string, string>;
  /** Same key, same session: a repeated tool call does not make a second charge page. */
  idempotencyKey: string;
  /** Minutes until the link stops working. Stripe allows 30 minutes to 24 hours. Default 60. */
  expiresInMinutes?: number;
  fetchImpl?: typeof fetch;
}

export interface CheckoutSession {
  id: string;
  url: string;
  expiresAt: string;
}

function form(input: CheckoutInput): URLSearchParams {
  const p = new URLSearchParams();
  p.set("mode", "payment");
  p.set("success_url", input.successUrl);
  p.set("cancel_url", input.cancelUrl);
  if (input.customerEmail) p.set("customer_email", input.customerEmail);
  p.set("expires_at", String(Math.floor(Date.now() / 1000) + Math.min(1440, Math.max(30, input.expiresInMinutes ?? 60)) * 60));
  input.items.forEach((it, i) => {
    if (!Number.isInteger(it.amountCents) || it.amountCents <= 0) throw new ToolError(`Item "${it.name}" needs a positive whole amount in cents.`);
    p.set(`line_items[${i}][quantity]`, String(it.quantity ?? 1));
    p.set(`line_items[${i}][price_data][currency]`, (input.currency ?? "sgd").toLowerCase());
    p.set(`line_items[${i}][price_data][unit_amount]`, String(it.amountCents));
    p.set(`line_items[${i}][price_data][product_data][name]`, it.name.slice(0, 250));
    if (it.description) p.set(`line_items[${i}][price_data][product_data][description]`, it.description.slice(0, 500));
  });
  for (const [k, v] of Object.entries(input.metadata ?? {})) p.set(`metadata[${k}]`, v.slice(0, 500));
  return p;
}

export async function createCheckoutSession(input: CheckoutInput): Promise<CheckoutSession> {
  if (!input.items.length) throw new ToolError("Nothing to pay for.");
  const f = input.fetchImpl ?? fetch;
  const res = await f(`${STRIPE}/checkout/sessions`, {
    method: "POST",
    headers: { authorization: `Bearer ${input.key}`, "content-type": "application/x-www-form-urlencoded", "idempotency-key": input.idempotencyKey },
    body: form(input),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; url?: string; expires_at?: number; error?: { message?: string } };
  if (!res.ok || !body.id || !body.url) throw new Error(`Stripe refused the checkout session: ${res.status} ${body.error?.message ?? ""}`);
  return { id: body.id, url: body.url, expiresAt: new Date((body.expires_at ?? 0) * 1000).toISOString() };
}

export type PaymentStatus = "paid" | "unpaid" | "expired" | "unknown";

export interface PaymentState {
  status: PaymentStatus;
  amountCents?: number;
  currency?: string;
}

export async function getPaymentState(key: string, sessionId: string, fetchImpl: typeof fetch = fetch): Promise<PaymentState> {
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) throw new ToolError("That is not a checkout session id.");
  const res = await fetchImpl(`${STRIPE}/checkout/sessions/${sessionId}`, { headers: { authorization: `Bearer ${key}` } });
  if (res.status === 404) return { status: "unknown" };
  const s = (await res.json().catch(() => ({}))) as { payment_status?: string; status?: string; amount_total?: number; currency?: string };
  if (!res.ok) throw new Error(`Stripe could not read the session: ${res.status}`);
  const status: PaymentStatus = s.payment_status === "paid" ? "paid" : s.status === "expired" ? "expired" : "unpaid";
  return { status, amountCents: s.amount_total, currency: s.currency?.toUpperCase() };
}

/** The get_payment_status tool. Stripe tells the truth; a webhook is not needed for a read. */
export function paymentStatusTool(brand: BrandConfig, key: () => string | undefined): ToolDef {
  return defineTool({
    name: "get_payment_status",
    title: "Check whether a payment went through",
    description: `Checks a ${brand.name} payment link made earlier. Returns paid, unpaid or expired. Use it after the person says they have paid.`,
    kind: "read",
    hints: { openWorldHint: true },
    input: { checkout_session_id: z.string().describe("The session id (cs_...) returned with the payment link.") },
    output: {
      status: z.enum(["paid", "unpaid", "expired", "unknown"]),
      amount: z.string().optional().describe("Amount in dollars with currency, when known."),
    },
    run: async ({ checkout_session_id }) => {
      const k = key();
      if (!k) throw new ToolError("Payments are not set up yet.");
      const s = await getPaymentState(k, checkout_session_id);
      const amount = s.amountCents != null ? `${s.currency} ${(s.amountCents / 100).toFixed(2)}` : undefined;
      return { data: { status: s.status, ...(amount ? { amount } : {}) }, text: `Payment status: ${s.status}${amount ? ` (${amount})` : ""}.` };
    },
  });
}
