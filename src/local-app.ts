import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { runLinkReview } from './link-review.js';

const host = '127.0.0.1';
const port = Number(process.env.DESIGN_QA_PORT ?? 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Set DESIGN_QA_PORT to a port between 1024 and 65535.');
const origin = `http://${host}:${port}`;
const output = resolve('out/link-runs');
const assetType = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.png', 'image/png'],
  ['.json', 'application/json; charset=utf-8'], ['.mjs', 'text/plain; charset=utf-8'],
]);
let active = false;

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function home(error?: string, values = new URLSearchParams()): string {
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Design QA Review</title>
<style>
:root{color-scheme:light;--paper:#f7f6f0;--ink:#1b2922;--muted:#4c5e52;--line:#d8dfd4;--accent:#204b35}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
.wrap{max-width:1070px;margin:auto;padding:0 28px}header{background:#12281d;color:#eef3e7}header .wrap{height:74px;display:flex;gap:18px;align-items:center;justify-content:space-between}header strong{font-size:1.1rem}header a{color:#deedce;font-size:.9rem}
main{display:grid;grid-template-columns:1fr 1.05fr;gap:65px;padding-top:70px!important;padding-bottom:54px!important}.intro{padding-top:13px}h1{max-width:560px;font-size:clamp(2.6rem,5vw,4.2rem);line-height:1.02;letter-spacing:-.067em;margin:0 0 22px}
.intro p{max-width:390px;color:var(--muted);font-size:1.04rem;margin:0 0 14px}.intro a{color:var(--accent);font-weight:680;text-underline-offset:.18em}
form{padding:28px;background:white;border:1px solid var(--line);border-radius:16px;box-shadow:0 12px 48px #2937290b}h2{font-size:1.25rem;letter-spacing:-.02em;margin:0 0 21px}label{font-size:.9rem;font-weight:700;display:block;margin:0 0 16px}label span{font-weight:450;color:var(--muted)}input{display:block;width:100%;padding:11px 12px;margin-top:5px;border:1px solid #b7c5b9;border-radius:7px;background:#fbfcfa;color:var(--ink);font:inherit}input:focus{outline:2px solid #318b6b;outline-offset:2px}
button{width:100%;background:var(--accent);color:white;border:0;padding:12px;border-radius:7px;font:inherit;font-weight:760;cursor:pointer}button[disabled]{opacity:.65;cursor:wait}.status{color:var(--muted);margin:14px 0 0;font-size:.86rem}.error{background:#faeee8;color:#803925;padding:9px 12px;border-radius:6px;margin:0 0 15px;font-size:.9rem}
@media(max-width:760px){.wrap{padding-inline:20px}main{grid-template-columns:1fr;gap:28px;padding-top:30px!important}.intro{padding-top:0}form{padding:20px}}
</style>
<header><div class="wrap"><strong>Design QA Review</strong><a href="/showcase/candidate/index.html">Example report ↗</a></div></header>
<main class="wrap">
<section class="intro"><h1>Review the release before it ships.</h1><p>Compare approved copy, the selected Figma frame, and a preview page. Get specific issues with evidence and a draft Playwright test for copy regressions.</p><a href="/showcase/candidate/index.html">See a release review</a></section>
<form action="/review" method="post"><h2>New review</h2>
${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}
<label>Google Docs <input name="copy" type="url" required maxlength="2000" placeholder="https://docs.google.com/document/…" value="${escape(values.get('copy') ?? '')}"></label>
<label>Figma frame <input name="design" type="url" required maxlength="2000" placeholder="https://www.figma.com/design/…?node-id=…" value="${escape(values.get('design') ?? '')}"></label>
<label>Website <span>(optional)</span><input name="site" type="url" maxlength="2000" placeholder="https://preview.example.com/launch" value="${escape(values.get('site') ?? '')}"></label>
<button type="submit">Run review</button><p class="status" role="status">Reports are saved on this computer.</p></form>
</main><script>document.querySelector('form').addEventListener('submit',()=>{const b=document.querySelector('button');b.disabled=true;b.textContent='Reviewing…';document.querySelector('.status').textContent='Reading the sources and preparing the report.'})</script>
</html>`;
}

function send(response: ServerResponse, status: number, content: string): void {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }).end(content);
}

async function readForm(request: IncomingMessage): Promise<URLSearchParams> {
  let text = '';
  for await (const chunk of request) {
    text += chunk.toString();
    if (Buffer.byteLength(text) > 22_000) throw new Error('The form is too large.');
  }
  return new URLSearchParams(text);
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'same-origin');
  response.setHeader('X-Frame-Options', 'DENY');
  if (request.headers.host !== `${host}:${port}`) return send(response, 403, 'Open the review app using its loopback address.');
  const path = request.url ?? '/';
  if (request.method === 'GET' && path === '/') return send(response, 200, home());
  if (request.method === 'POST' && path === '/review') {
    if (request.headers.origin !== origin || !request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
      return send(response, 403, 'Use the review form on this computer.');
    }
    if (active) return send(response, 429, home('Another review is running.'));
    active = true;
    let values = new URLSearchParams();
    try {
      values = await readForm(request);
      const id = randomUUID();
      await runLinkReview({ copy: values.get('copy') ?? '', design: values.get('design') ?? '',
        site: values.get('site') ?? '', output: resolve(output, id) });
      response.writeHead(303, { Location: `/runs/${id}/index.html` }).end();
    } catch (error) {
      send(response, 400, home(error instanceof Error ? error.message : 'The review could not be completed.', values));
    } finally { active = false; }
    return;
  }
  if (request.method === 'GET') {
    const part = /^\/(runs\/[0-9a-f-]{36}|showcase\/(?:candidate|clean))\/((?:evidence\/)?[a-zA-Z0-9_.-]+)$/.exec(path);
    if (part?.[1] && part[2]) {
      const directory = part[1].startsWith('runs/') ? resolve(output, part[1].slice(5)) : resolve('docs', part[1]);
      const type = assetType.get(extname(part[2]));
      if (type) {
        try {
          const data = await readFile(resolve(directory, part[2]));
          response.writeHead(200, { 'Content-Type': type }).end(data);
          return;
        } catch { return send(response, 404, 'Report file not found.'); }
      }
    }
  }
  send(response, 404, 'Page not found.');
}

createServer((request, response) => {
  void handle(request, response).catch(() => send(response, 500, 'The local review could not be completed.'));
}).listen(port, host, () => console.log(`Design QA Review is listening on ${origin}`));
