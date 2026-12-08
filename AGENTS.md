# AGENTS.md

Shared kit for Kelin Studio brand MCP servers. TypeScript, official MCP SDK, zod 4. Runs in Next.js route handlers and Workers.

## Run

Do not run builds or tests on a laptop. Use the build pool: `kelin-build --install "npm install" . -- 'npx tsc --noEmit; npx vitest run'`.

## Layout

- `src/tool.ts` defineTool: title and four hints from `kind` (read, prepare, write, destructive); every reply has structuredContent, text, privacy and contact.
- `src/server.ts` createAgentHandler: stateless Streamable HTTP, rate limits, lazy 401.
- `src/consent.ts` prepare then confirm with an HMAC token (15 minutes, bound to the data).
- `src/oauth/` OAuth 2.1 server with email and code sign-in, CIMD, DCR, PKCE S256, store adapter.
- `src/checkout.ts` Stripe Checkout Session and get_payment_status over fetch.
- `src/discovery.ts` server card, llms.txt block, agents.md, server.json, Link header, JSON-LD.
- `src/ui.ts` MCP Apps card.

## Rules

No em or en dashes. Plain English. A write tool never runs without a confirm_token from its prepare tool and user_confirmed: true.
Never ask an agent flow for passwords, card numbers or government ID numbers.
