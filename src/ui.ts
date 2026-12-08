/* MCP Apps cards (SEP-1865): a small self-contained HTML page a host may show in a sandboxed frame next to a tool
   result. The tool still returns the full text, so a client without MCP Apps loses nothing. The card talks to the
   host with JSON-RPC over postMessage: ui/initialize, then ui/notifications/tool-result carries the tool's reply. */

export const MCP_APP_MIME = "text/html;profile=mcp-app";

export interface UiResource {
  uri: string;
  name: string;
  html: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface CardStyle {
  /** Brand accent colour, a CSS colour. */
  accent: string;
  font?: string;
}

/** A card that renders a result's `card` field: { title, rows: [[label, value]...], note?, link?: {label, url} }. */
export function cardResource(uri: string, brandName: string, style: CardStyle): UiResource {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(brandName)}</title>
<style>
:root{color-scheme:light dark;--accent:${esc(style.accent)}}
*{box-sizing:border-box}body{margin:0;padding:12px;font:14px/1.45 ${style.font ?? "system-ui,-apple-system,Segoe UI,sans-serif"};background:transparent;color:CanvasText}
.card{border:1px solid color-mix(in srgb,CanvasText 18%,transparent);border-left:4px solid var(--accent);border-radius:10px;padding:14px 16px;max-width:460px}
h1{font-size:16px;margin:0 0 8px}dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;margin:0}dt{opacity:.65}dd{margin:0;font-weight:600;word-break:break-word}
p{margin:10px 0 0;opacity:.8;font-size:13px}a.btn{display:inline-block;margin-top:12px;padding:8px 14px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;font-weight:600}
</style></head><body><div class="card" id="c"><h1>${esc(brandName)}</h1><p id="n">Waiting for the result.</p></div>
<script>
(function(){
  var id=0,pending={};
  function send(m){parent.postMessage(m,"*")}
  function request(method,params){return new Promise(function(res){var i=++id;pending[i]=res;send({jsonrpc:"2.0",id:i,method:method,params:params})})}
  function esc(s){return String(s).replace(/[&<>"']/g,function(c){return "&#"+c.charCodeAt(0)+";"})}
  function render(r){
    var d=r&&r.structuredContent&&r.structuredContent.card; var c=document.getElementById("c");
    if(!d){var t=r&&r.content&&r.content[0]&&r.content[0].text;c.innerHTML="<h1>${esc(brandName)}</h1><p>"+esc(t||"Done.")+"</p>";return}
    var h="<h1>"+esc(d.title)+"</h1><dl>";
    (d.rows||[]).forEach(function(x){h+="<dt>"+esc(x[0])+"</dt><dd>"+esc(x[1])+"</dd>"});
    h+="</dl>"; if(d.note)h+="<p>"+esc(d.note)+"</p>";
    if(d.link&&/^https:/.test(d.link.url))h+='<a class="btn" target="_blank" rel="noopener" href="'+esc(d.link.url)+'">'+esc(d.link.label)+"</a>";
    c.innerHTML=h;
  }
  window.addEventListener("message",function(e){
    var m=e.data; if(!m||m.jsonrpc!=="2.0")return;
    if(m.id!==undefined&&pending[m.id]&&(m.result!==undefined||m.error)){pending[m.id](m);delete pending[m.id];return}
    if(m.method==="ui/notifications/tool-result")render(m.params);
  });
  request("ui/initialize",{protocolVersion:"2026-01-26",appInfo:{name:"${esc(brandName)} card",version:"1.0.0"},appCapabilities:{}}).then(function(){send({jsonrpc:"2.0",method:"ui/notifications/initialized",params:{}})});
})();
</script></body></html>`;
  return { uri, name: `${brandName} card`, html };
}
