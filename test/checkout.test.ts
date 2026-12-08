import { describe, expect, it } from "vitest";
import { createCheckoutSession, getPaymentState, paymentStatusTool } from "../src/checkout";
import { brand } from "./fixture";

describe("checkout", () => {
  it("posts a payment-mode session with sgd line items and an idempotency key", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1", expires_at: 1900000000 }));
    }) as unknown as typeof fetch;
    const s = await createCheckoutSession({ key: "rk_test_x", items: [{ name: "Deposit", amountCents: 5000 }], successUrl: "https://example.test/ok", cancelUrl: "https://example.test/no", idempotencyKey: "k1", fetchImpl: f });
    expect(s.url).toContain("checkout.stripe.com");
    const body = new URLSearchParams(String(seen!.init.body));
    expect(body.get("mode")).toBe("payment");
    expect(body.get("line_items[0][price_data][currency]")).toBe("sgd");
    expect(body.get("line_items[0][price_data][unit_amount]")).toBe("5000");
    expect((seen!.init.headers as Record<string, string>)["idempotency-key"]).toBe("k1");
    expect((seen!.init.headers as Record<string, string>).authorization).toBe("Bearer rk_test_x");
  });
  it("rejects non-integer amounts and empty carts", async () => {
    const f = (async () => new Response("{}")) as unknown as typeof fetch;
    await expect(createCheckoutSession({ key: "k", items: [{ name: "x", amountCents: 12.5 }], successUrl: "https://a.b", cancelUrl: "https://a.b", idempotencyKey: "i", fetchImpl: f })).rejects.toThrow();
    await expect(createCheckoutSession({ key: "k", items: [], successUrl: "https://a.b", cancelUrl: "https://a.b", idempotencyKey: "i", fetchImpl: f })).rejects.toThrow();
  });
  it("maps Stripe status", async () => {
    const mk = (b: object, status = 200) => (async () => new Response(JSON.stringify(b), { status })) as unknown as typeof fetch;
    expect((await getPaymentState("k", "cs_test_1", mk({ payment_status: "paid", amount_total: 5000, currency: "sgd" }))).status).toBe("paid");
    expect((await getPaymentState("k", "cs_test_1", mk({ payment_status: "unpaid", status: "open" }))).status).toBe("unpaid");
    expect((await getPaymentState("k", "cs_test_1", mk({ payment_status: "unpaid", status: "expired" }))).status).toBe("expired");
    expect((await getPaymentState("k", "cs_test_1", mk({}, 404))).status).toBe("unknown");
    await expect(getPaymentState("k", "../evil")).rejects.toThrow();
  });
  it("the tool is a read tool with an output schema", () => {
    const t = paymentStatusTool(brand, () => "k");
    expect(t.kind).toBe("read");
    expect(t.hints?.openWorldHint).toBe(true);
  });
});
