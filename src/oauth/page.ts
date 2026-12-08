import type { BrandConfig } from "../config";

/* The email-and-code sign-in page. Plain HTML with inline CSS and no script, so it works inside the in-app browsers
   Claude and ChatGPT use. It names the app and the host it will return to, as the MCP authorization spec requires. */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

type View =
  | { stage: "error"; message: string }
  | { stage: "email"; blob: string; clientName: string; redirectHost: string; message?: string }
  | { stage: "code"; blob: string; clientName: string; redirectHost: string; email?: string; message?: string };

export function authorizePage(b: BrandConfig, v: View): string {
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Sign in to ${esc(b.name)}</title>
<style>body{margin:0;font:16px/1.5 system-ui,-apple-system,sans-serif;background:#f6f6f4;color:#1a1a1a;display:grid;place-items:center;min-height:100vh;padding:16px}
main{background:#fff;border-radius:14px;padding:28px;max-width:380px;width:100%;box-shadow:0 2px 18px #0001}h1{font-size:20px;margin:0 0 6px}p{margin:8px 0;color:#444}
label{display:block;margin:16px 0 6px;font-weight:600}input{width:100%;padding:12px;font-size:18px;border:1px solid #bbb;border-radius:8px;box-sizing:border-box}
button{margin-top:16px;width:100%;padding:13px;font-size:16px;font-weight:600;border:0;border-radius:8px;background:#1a1a1a;color:#fff;cursor:pointer}
.err{color:#b00020}.small{font-size:13px;color:#666}a{color:inherit}</style></head><body><main>`;
  const foot = `<p class="small">${esc(b.entity)}. <a href="${esc(b.privacyUrl)}">Privacy</a></p></main></body></html>`;
  if (v.stage === "error") return `${head}<h1>Cannot sign in</h1><p class="err">${esc(v.message)}</p>${foot}`;
  const who = `<p><strong>${esc(v.clientName)}</strong> wants to use ${esc(b.name)} for you. After sign-in you return to ${esc(v.redirectHost)}.</p>`;
  const err = v.message ? `<p class="err">${esc(v.message)}</p>` : "";
  if (v.stage === "email") {
    return `${head}<h1>Sign in to ${esc(b.name)}</h1>${who}${err}<form method="post"><input type="hidden" name="blob" value="${esc(v.blob)}"><input type="hidden" name="action" value="send">
<label for="e">Your email</label><input id="e" name="email" type="email" autocomplete="email" required autofocus><button>Send me a code</button></form><p class="small">We email a 6 digit code. No password.</p>${foot}`;
  }
  return `${head}<h1>Enter your code</h1><p>We sent a 6 digit code to <strong>${esc(v.email ?? "your email")}</strong>. It works for 10 minutes.</p>${err}<form method="post"><input type="hidden" name="blob" value="${esc(v.blob)}"><input type="hidden" name="action" value="verify">
<label for="c">Code</label><input id="c" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" required autofocus><button>Continue</button></form>${foot}`;
}
