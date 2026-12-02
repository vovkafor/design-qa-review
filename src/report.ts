export interface Finding {
  id: string;
  kind: 'missing' | 'copy' | 'order' | 'geometry' | 'visual' | 'behavior';
  title: string;
  expected: string;
  actual: string;
  source: string;
  evidence?: { expected: string; actual: string };
  draft?: string;
  review?: string;
}

export interface ReportInput {
  title: string;
  source: { copy: string; design: string; site: string };
  viewport: { width: number; height: number };
  findings: Finding[];
  behavior: { passed: boolean; steps: Array<{ name: string; passed: boolean; detail: string }> };
  summary: { elapsedMs: number; visualReview: string };
}

const kindLabels: Record<Finding['kind'], string> = {
  missing: 'Missing content',
  copy: 'Copy',
  order: 'Block order',
  geometry: 'Geometry',
  visual: 'Visual difference',
  behavior: 'Behavior',
};

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function sourceLink(value: string): string {
  const parts = value.split(/( → | · )/);
  if (parts.length > 1) return parts.map((part, index) => index % 2 ? escapeHtml(part) : sourceLink(part)).join('');
  const label = escapeHtml(value);
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) {
      return `<a href="${escapeHtml(url.href)}">${label}</a>`;
    }
  } catch {
    // A source may also be a local path or a reference to a DOM selector.
  }
  return label;
}

function assetPath(value: string): string | undefined {
  // Permit only relative raster paths generated in the report's own evidence directory.
  if (/^evidence\/(?:[\w-]+\/)*[\w.-]+\.(?:png|webp|jpeg|jpg)$/i.test(value)) {
    return escapeHtml(value);
  }
  return undefined;
}

function renderEvidence(finding: Finding): string {
  if (!finding.evidence) return '';
  const expected = assetPath(finding.evidence.expected);
  const actual = assetPath(finding.evidence.actual);
  if (!expected || !actual) return '';
  const figures = `<div class="evidence">
    <figure><figcaption>Reference</figcaption><img src="${expected}" alt="Reference crop for ${escapeHtml(finding.title)}" loading="lazy" decoding="async"></figure>
    <figure><figcaption>Rendered page</figcaption><img src="${actual}" alt="Rendered page crop for ${escapeHtml(finding.title)}" loading="lazy" decoding="async"></figure>
  </div>`;
  return finding.kind === 'visual' ? figures : `<details><summary>Compare screenshots</summary>${figures}</details>`;
}

function renderFinding(finding: Finding, index: number): string {
  return `<article class="finding" aria-labelledby="finding-${index}">
    <div class="finding-head"><span class="kind">${kindLabels[finding.kind]}</span><span class="finding-id">${escapeHtml(finding.id)}</span></div>
    <h3 id="finding-${index}">${escapeHtml(finding.title)}</h3>
    <dl class="compare">
      <div><dt>Expected</dt><dd>${escapeHtml(finding.expected)}</dd></div>
      <div><dt>Actual</dt><dd>${escapeHtml(finding.actual)}</dd></div>
    </dl>
    ${renderEvidence(finding)}
    ${finding.review ? `<div class="note"><h4>Local vision model</h4><p>${escapeHtml(finding.review)}</p></div>` : ''}
    ${finding.draft ? `<div class="note"><h4>Figma comment draft</h4><p>${escapeHtml(finding.draft)}</p></div>` : ''}
    <div class="citation"><span>Evidence source</span><p>${sourceLink(finding.source)}</p></div>
  </article>`;
}

function renderBehavior(behavior: ReportInput['behavior']): string {
  if (!behavior.steps.length) return '<p class="subtle">No behavior checks ran.</p>';
  return `<ul class="steps">${behavior.steps.map(step => `<li>
    <span class="status ${step.passed ? 'pass' : 'fail'}">${step.passed ? 'Passed' : 'Failed'}</span>
    <div><strong>${escapeHtml(step.name)}</strong><p>${escapeHtml(step.detail)}</p></div>
  </li>`).join('')}</ul>`;
}

const css = `
:root{color-scheme:light;--paper:#f2f3f8;--white:#fff;--ink:#171b31;--muted:#555b76;--line:#daddE9;--accent:#4033a0;--soft:#eeecff;--green:#175339;--green-bg:#dff2e8;--red:#862b3e;--red-bg:#fce9eb}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 ui-sans-serif,system-ui,sans-serif}
p,h1,h2,h3,h4,figure,dl,dd{margin:0}
a{color:#35248d;text-underline-offset:.2em;overflow-wrap:anywhere}
a:focus-visible{outline:3px solid #6948d3;outline-offset:3px}
.wrap{max-width:1100px;margin:auto;padding:0 28px}
.hero{background:#1e2042;color:#fff;border-bottom:5px solid #8976fb;padding:54px 0 38px}
.brand{font-size:.78rem;text-transform:uppercase;letter-spacing:.17em;font-weight:750;color:#cbc4ff}
h1{font-size:clamp(2.1rem,6vw,4.05rem);line-height:1.08;letter-spacing:-.055em;margin:10px 0 14px;overflow-wrap:anywhere}
.hero p:last-child{color:#e1defa}
.skip{position:absolute;top:10px;left:10px;transform:translateY(-150%);background:#fff;padding:8px 12px;z-index:2}
.skip:focus{transform:translateY(0)}
main{padding-top:28px!important;padding-bottom:46px!important}
.dashboard,.sources,.compare,.evidence{display:grid;gap:12px}
.dashboard{grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:16px}
.dashboard>div,.sources,.panel,.finding,.empty{background:var(--white);border:1px solid var(--line);border-radius:15px}
.dashboard>div{padding:17px 20px}
dt,.citation span{font-size:.73rem;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);font-weight:750}
.dashboard dd{font-size:clamp(1.1rem,2vw,1.55rem);font-weight:730;line-height:1.35;margin-top:4px}
.panel{padding:20px 24px;margin-bottom:30px}
.panel h2{font-size:1.26rem;margin-bottom:10px}
.sources{grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-bottom:30px;padding:18px 24px}
.sources dd,.citation p{overflow-wrap:anywhere}
section>h2{font-size:1.8rem;letter-spacing:-.03em;margin:0 0 13px}
.section-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:8px 14px;margin-bottom:14px}
.section-head h2{font-size:1.8rem;letter-spacing:-.03em}
.subtle,.finding-id{color:var(--muted)}
.subtle{font-size:.93rem}
.finding,.empty{padding:23px 24px;margin-bottom:14px}
.finding-head{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
.finding-id{font-size:.8rem;overflow-wrap:anywhere}
.kind,.status{display:inline-block;border-radius:999px;padding:3px 10px;font-size:.76rem;font-weight:730;width:max-content}
.kind{color:var(--accent);background:var(--soft)}
.status.pass{color:var(--green);background:var(--green-bg)}
.status.fail{color:var(--red);background:var(--red-bg)}
.finding h3{font-size:1.23rem;letter-spacing:-.018em;margin:9px 0 13px}
.compare,.evidence{grid-template-columns:repeat(2,minmax(0,1fr))}
.compare>div,.note,.evidence figure{border:1px solid var(--line);border-radius:10px;overflow:hidden}
.compare>div,.note{background:#f8f8fc;padding:10px 13px}
.compare dd,.note p{white-space:pre-wrap;overflow-wrap:anywhere}
.evidence,.note{margin-top:12px}
.evidence figure{background:#f3f3fa}
.evidence figcaption{padding:7px 12px;border-bottom:1px solid var(--line);font-size:.82rem;font-weight:730}
.evidence img{display:block;width:100%;height:auto;max-height:360px;object-fit:contain;object-position:center}
.note h4{font-size:.88rem}
.note p,.citation p{color:var(--muted);font-size:.9rem}
.citation{margin-top:14px;border-top:1px solid var(--line);padding-top:10px}
.steps{margin:0;padding:0;list-style:none}
.steps li{display:grid;grid-template-columns:79px minmax(0,1fr);align-items:start;gap:10px;padding:10px 0;border-top:1px solid var(--line)}
.steps li:first-child{border-top:0;padding-top:2px}
.steps p{color:var(--muted);overflow-wrap:anywhere}
.empty h3{font-size:1.1rem}
footer{border-top:1px solid var(--line);padding:19px 0;color:var(--muted);font-size:.85rem}
@media(max-width:720px){.wrap{padding-inline:18px}.hero{padding:36px 0 28px}.dashboard{grid-template-columns:repeat(2,minmax(0,1fr))}.sources{grid-template-columns:1fr;gap:10px}.finding,.empty,.panel{padding:17px}.dashboard>div{padding:12px}}
@media(max-width:380px){.compare,.evidence{grid-template-columns:1fr}}
@media print{body,.hero{background:#fff;color:#161626}.hero p:last-child,.brand{color:#383851}.hero{padding:0 0 14px}.wrap{padding-inline:0}.finding,.panel,.dashboard,.sources{break-inside:avoid}.skip{display:none}}
`;

export function renderReport(input: ReportInput): string {
  const title = escapeHtml(input.title);
  const viewport = escapeHtml(`${input.viewport.width} × ${input.viewport.height}`);
  const elapsed = Number.isFinite(input.summary.elapsedMs) ? `${Math.round(input.summary.elapsedMs).toLocaleString('en-US')} ms` : 'Unavailable';
  const findings = input.findings;
  const behaviorCount = input.behavior.steps.length;
  const behaviorStatus = behaviorCount ? (input.behavior.passed ? 'Passed' : 'Failed') : 'Not run';
  const draftCount = findings.filter(finding => finding.draft).length;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${title} · Design QA Review</title><style>${css}</style></head>
<body><a class="skip" href="#review">Skip to report</a>
<header class="hero"><div class="wrap"><p class="brand">Design QA Review</p><h1>${title}</h1><p>CopyDoc → Figma → rendered page</p></div></header>
<main id="review" class="wrap">
  <dl class="dashboard"><div><dt>Findings</dt><dd>${findings.length}</dd></div><div><dt>Behavior checks</dt><dd>${behaviorStatus}</dd></div><div><dt>Viewport</dt><dd>${viewport}</dd></div><div><dt>Run time</dt><dd>${elapsed}</dd></div></dl>
  <dl class="sources"><div><dt>CopyDoc</dt><dd>${sourceLink(input.source.copy)}</dd></div><div><dt>Design frame</dt><dd>${sourceLink(input.source.design)}</dd></div><div><dt>Rendered page</dt><dd>${sourceLink(input.source.site)}</dd></div></dl>
  <section class="panel" aria-labelledby="behavior"><h2 id="behavior">Browser behavior</h2>${renderBehavior(input.behavior)}</section>
  <section aria-labelledby="findings"><div class="section-head"><h2 id="findings">Review findings</h2><p class="subtle">${draftCount ? `${draftCount} Figma comment draft${draftCount === 1 ? '' : 's'} ready for review` : escapeHtml(input.summary.visualReview)}</p></div>
    ${draftCount ? `<p class="subtle" style="margin-bottom:14px">${escapeHtml(input.summary.visualReview)}</p>` : ''}
    ${findings.length ? findings.map(renderFinding).join('') : '<div class="empty"><h3>No discrepancies found</h3><p class="subtle">The checked inputs matched at this viewport.</p></div>'}
  </section>
</main>
<footer><div class="wrap">Generated by Design QA Review</div></footer></body></html>`.replace(/^[ \t]+$/gm, '');
}
