<!-- ez-banner:start -->
<p align="center">
  <a href="https://kelin.studio"><img src=".github/assets/banner.png" alt="Agent Kit, by Kelin Studio" width="100%"></a>
</p>
<!-- ez-banner:end -->

# agent-kit

Shared TypeScript kit for brand MCP servers by Kelin Studio. It lets an AI agent (Claude, ChatGPT, Gemini and others) book, quote or pay for a person on a brand's own site, and confirm it back through the agent, by email and by WhatsApp.

Each brand copies the kit into its own repo with `scripts/sync.sh`, so a brand site has no dependency on this repo at run time.

## What is in it

| Module | What it does |
|---|---|
| `defineTool` | One shape for every tool: title, all four hints, typed output, text always, privacy and contact in every reply |
| `consent` | `prepare_*` returns a summary, the data shared, the privacy notice and a 15 minute confirm token. The write tool needs the token and `user_confirmed: true` |
| `limits` | Per address rate limits and a repeat check |
| `contact`, `privacy` | The blocks every reply carries |
| `oauth` | OAuth 2.1 with email and one-time code sign-in, CIMD and DCR, PKCE S256, real 401, lazy authentication, storage adapter |
| `checkout` | Stripe Checkout Session from a tool, restricted key, `get_payment_status` |
| `discovery` | Server card, llms.txt block, agents.md, server.json, Link header, JSON-LD |
| `ui` | MCP Apps cards. The text reply is always complete |

## Use

```ts
const tool = defineTool({
  name: "get_hours", title: "Opening hours", description: "Opening hours of the business.",
  kind: "read", input: {}, output: { hours: z.array(z.string()) },
  run: (_a, { brand }) => ({ data: { hours: brand.contact.hours ?? [] } }),
});
export const { POST, GET, DELETE, OPTIONS } = createAgentHandler({ brand, tools: [tool] });
```

`oauth` and `checkout` are covered by unit tests only so far. First live users: EAC Painting (booking pilot).

## Develop

```bash
kelin-build --install "npm install" . -- 'npx tsc --noEmit; npx vitest run'
scripts/sync.sh ../some-brand/nextjs
```

## Licence

MIT. Built by Kelin Studio in Singapore.

<!-- ez-footer:start -->
---

<p align="center">
  <a href="https://kelin.studio"><img src=".github/assets/footer.png" alt="Kelin Studio" width="100%"></a>
</p>

<p align="center">
  <a href="https://kelin.studio">Website</a> &nbsp;&middot;&nbsp;
  <a href="https://github.com/Kelin-Studio">GitHub</a>
</p>

<p align="center">
  <sub>Built by <a href="https://kelin.studio">Kelin Studio</a>.</sub>
</p>
<!-- ez-footer:end -->
