export type LinkReportFinding = {
  id: string;
  kind: string;
  title: string;
  expected: string;
  actual: string;
  source: string;
  evidence?: { expected: string; actual: string };
  review?: string;
  draft?: string;
};

export type LinkReportInput = {
  title: string;
  sources: { copy: string; design: string; site: string };
  viewport: { width: number; height: number };
  coverage: { copy: number; design: number; site: number; uncertain: number };
  findings: LinkReportFinding[];
  overview?: { expected: string; actual: string };
  tests?: string;
  notes: string[];
};

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function sourceUrl(value: string): URL | undefined {
  if (/\s/.test(value)) return;
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url;
  } catch {
    // An exported reference can have a human-readable name instead of a URL.
  }
}

function reference(value: string, compact = false): string {
  const url = sourceUrl(value);
  if (url) {
    const label = compact ? url.host : value;
    return `<a href="${escape(url.href)}" title="${escape(url.href)}">${escape(label)}</a>`;
  }
  const parts = value.split(/( → | · )/);
  if (!compact && parts.length > 1) {
    return parts.map((part, index) => index % 2 ? escape(part) : reference(part.trim())).join('');
  }
  return escape(value);
}

function localFile(path: string | undefined, extension: RegExp): string | undefined {
  if (!path) return;
  const parts = path.split('/');
  if (!parts.every(part => /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(part)) || !extension.test(path)) return;
  return escape(path);
}

const labels: Record<string, string> = {
  copy: 'Copy',
  missing: 'Missing content',
  order: 'Order',
  geometry: 'Layout',
  visual: 'Appearance',
  behavior: 'Behavior',
  structure: 'Layout',
  spacing: 'Spacing',
  ambiguity: 'Needs review',
};

function kindLabel(kind: string): string {
  if (Object.hasOwn(labels, kind)) return labels[kind]!;
  return kind.replace(/[-_]/g, ' ').replace(/^\w/, letter => letter.toUpperCase()) || 'Finding';
}

function pair(evidence: LinkReportFinding['evidence'], overview = false): string {
  const expected = localFile(evidence?.expected, /\.(png|webp|jpe?g)$/i);
  const actual = localFile(evidence?.actual, /\.(png|webp|jpe?g)$/i);
  if (!expected || !actual) return '';
  return `<div class="pair${overview ? ' overview-pair' : ''}">
    <figure>
      <figcaption><span class="marker marker-reference" aria-hidden="true"></span><span>Figma reference</span></figcaption>
      <a class="screenshot" href="${expected}" aria-label="Open Figma screenshot at full size"><img src="${expected}" alt="Reference view from Figma" decoding="async"></a>
    </figure>
    <figure>
      <figcaption><span class="marker marker-site" aria-hidden="true"></span><span>Website capture</span></figcaption>
      <a class="screenshot" href="${actual}" aria-label="Open website screenshot at full size"><img src="${actual}" alt="Captured view from the browser" decoding="async"></a>
    </figure>
  </div>`;
}

function displayComparison(finding: LinkReportFinding): [string, string] {
  const { expected, actual } = finding;
  if (finding.kind !== 'copy' || expected === actual || Math.max(expected.length, actual.length) > 400) {
    return [escape(expected), escape(actual)];
  }
  const before = Array.from(expected);
  const after = Array.from(actual);
  let prefix = 0;
  let suffix = 0;
  const commonLength = Math.min(before.length, after.length);
  while (prefix < commonLength && before[prefix] === after[prefix]) prefix++;
  while (prefix + suffix < commonLength && before[before.length - suffix - 1] === after[after.length - suffix - 1]) suffix++;
  const highlight = (characters: string[]) => {
    const end = characters.length - suffix;
    const changed = characters.slice(prefix, end).join('');
    const marker = changed ? `<mark>${escape(changed)}</mark>` : '';
    return escape(characters.slice(0, prefix).join('')) + marker + escape(characters.slice(end).join(''));
  };
  return [highlight(before), highlight(after)];
}

function renderIssue(finding: LinkReportFinding, index: number, overview: string): string {
  const imagePair = pair(finding.evidence);
  const [expected, actual] = displayComparison(finding);
  return `<article id="issue-${index + 1}" class="issue-detail" tabindex="-1" aria-labelledby="issue-title-${index + 1}">
    <div class="issue-meta"><span class="category">${escape(kindLabel(finding.kind))}</span></div>
    <h3 id="issue-title-${index + 1}">${escape(finding.title)}</h3>
    <dl class="comparison">
      <div><dt>Expected</dt><dd>${expected}</dd></div>
      <div><dt>Observed</dt><dd>${actual}</dd></div>
    </dl>
    ${imagePair || (overview ? '<p class="context-link"><a href="#page-context">View the complete page comparison</a></p>' : '')}
    ${finding.review ? `<div class="support"><strong>Review note</strong><p>${escape(finding.review)}</p></div>` : ''}
    ${finding.draft ? `<details class="draft"><summary>Comment draft</summary><p>${escape(finding.draft)}</p></details>` : ''}
    <p class="evidence-source"><strong>Evidence source</strong> ${reference(finding.source)}</p>
  </article>`;
}

const styles = `
:root { color-scheme: light; --ink:#202a26; --muted:#58665f; --paper:#f5f6f1; --white:#fff; --line:#d7ddd4; --forest:#164b38; --mint:#d8eddd; --warm:#f8e7ce; }
* { box-sizing:border-box; }
html { scroll-padding-top:20px; }
body { margin:0; background:var(--paper); color:var(--ink); font:15px/1.55 ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; }
p,h1,h2,h3,dl,dd,figure { margin:0; }
a { color:var(--forest); text-decoration-thickness:1px; text-underline-offset:.23em; }
a:focus-visible,summary:focus-visible { outline:3px solid #237555; outline-offset:4px; }
.wrap { width:min(1420px,100%); margin-inline:auto; padding-inline:clamp(20px,4vw,58px); }
.skip { transform:translateY(-200%); position:absolute; top:12px; left:12px; padding:8px 12px; background:var(--white); z-index:4; }
.skip:focus { transform:translateY(0); }
.top { border-bottom:1px solid var(--line); background:var(--white); }
.bar { min-height:66px; display:flex; align-items:center; justify-content:space-between; gap:12px 22px; flex-wrap:wrap; }
.wordmark { display:flex; align-items:center; gap:10px; font-weight:760; white-space:nowrap; }
.logo { width:25px; height:25px; display:grid; place-items:center; border-radius:8px; background:#163f30; color:#e4f4e8; font-size:15px; line-height:1; }
.bar nav { display:flex; flex-wrap:wrap; gap:10px 20px; font-size:13px; font-weight:690; }
.bar nav a { text-decoration:none; }
.bar nav a:hover,.issue-nav a:hover strong { text-decoration:underline; text-underline-offset:.2em; }
.hero { background:#e6ede2; border-bottom:1px solid var(--line); }
.intro { display:grid; grid-template-columns:minmax(0,1.55fr) minmax(240px,1fr); gap:28px; align-items:end; padding-block:38px 32px; }
.eyebrow,.comparison dt,.sources dt,.metric-label { color:var(--muted); font-size:12px; font-weight:770; letter-spacing:.06em; text-transform:uppercase; }
h1 { margin-top:3px; font-size:clamp(35px,5vw,66px); font-weight:760; letter-spacing:-.055em; line-height:1.02; overflow-wrap:anywhere; }
.intro p { margin-top:12px; font-size:clamp(14px,1.25vw,17px); color:#405148; max-width:58ch; }
.metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px; align-items:start; border-left:1px solid #c9d5c8; padding-left:22px; }
.metrics dd { font-size:clamp(25px,3.3vw,42px); line-height:1.08; font-weight:740; letter-spacing:-.052em; }
.metrics dt { margin-top:4px; }
main { padding-block:22px 44px; }
.sources { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); background:var(--white); border:1px solid var(--line); border-radius:12px; margin-bottom:27px; }
.sources > div { padding:11px 16px; min-width:0; }
.sources > div + div { border-left:1px solid var(--line); }
.sources dd { display:flex; flex-wrap:wrap; align-items:baseline; gap:2px 10px; color:#343f39; overflow-wrap:anywhere; }
.sources small { color:var(--muted); white-space:nowrap; font-size:12px; }
.section-head { display:flex; align-items:baseline; justify-content:space-between; gap:8px 16px; flex-wrap:wrap; margin-bottom:10px; }
h2 { font-size:24px; line-height:1.15; font-weight:760; letter-spacing:-.035em; }
.subtle { color:var(--muted); font-size:13px; }
.workspace { display:grid; grid-template-columns:minmax(207px,275px) minmax(0,1fr); align-items:start; gap:18px; }
.issue-nav { position:sticky; top:18px; background:var(--white); border:1px solid var(--line); border-radius:12px; }
.issue-nav ol { list-style:none; margin:0; padding:6px; max-height:calc(100vh - 36px); overflow:auto; }
.issue-nav li + li { border-top:1px solid #eef0eb; }
.issue-nav a { display:block; padding:10px 12px; border-radius:7px; text-decoration:none; color:var(--ink); overflow-wrap:anywhere; }
.issue-nav .item-kind { font-size:11px; font-weight:740; color:var(--muted); }
.issue-nav strong { display:block; font-size:14px; line-height:1.37; }
.workspace:not(:has(.issue-detail:target)) .issue-nav li:first-child a { background:#e5efe5; box-shadow:inset 3px 0 #36805b; }
.issue-detail { background:var(--white); border:1px solid var(--line); border-radius:12px; padding:clamp(16px,2.05vw,30px); min-width:0; overflow-wrap:anywhere; }
.issue-detail:focus { outline:none; }
.workspace:not(:has(.issue-detail:target)) .issue-detail:not(:first-child),.workspace:has(.issue-detail:target) .issue-detail:not(:target) { display:none; }
.issue-meta { display:flex; flex-wrap:wrap; gap:8px; align-items:center; font-size:12px; color:var(--muted); }
.category { display:inline-flex; border-radius:5px; font-weight:740; padding:2px 7px; color:#214a35; background:#e5eee3; }
.issue-detail h3 { margin:7px 0 14px; font-size:clamp(22px,2.4vw,34px); line-height:1.15; letter-spacing:-.04em; }
.comparison,.pair { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.comparison > div { background:#f1f5ee; border:1px solid #e1e7dd; border-radius:8px; padding:10px 12px; }
.comparison > div + div { background:#fcf5e9; border-color:#eee1c9; }
.comparison dd,.support p,.draft p { white-space:pre-wrap; overflow-wrap:anywhere; }
.comparison dd { margin-top:2px; }
.comparison mark { color:inherit; background:#cfe7d0; border-radius:2px; box-shadow:0 1px #42845a; }
.comparison > div + div mark { background:#f5dbb5; box-shadow:0 1px #ac682e; }
.pair { margin-top:12px; }
.pair figure { min-width:0; border:1px solid var(--line); border-radius:8px; overflow:hidden; background:#f3f4ef; }
.pair figcaption { display:flex; align-items:center; gap:7px; padding:8px 11px; font-size:13px; font-weight:700; background:var(--white); border-bottom:1px solid var(--line); }
.marker { width:8px; height:8px; border-radius:50%; }
.marker-reference { background:#387b57; }
.marker-site { background:#9c5f19; }
.screenshot { display:grid; align-items:start; justify-items:center; padding:8px; }
.screenshot:focus-visible { outline-offset:-4px; }
.pair img { display:block; width:100%; height:auto; max-height:500px; object-fit:contain; object-position:top; }
.overview-pair img { max-height:440px; }
.context-link,.support,.draft,.evidence-source { margin-top:12px; }
.support,.draft { padding:9px 12px; border:1px solid var(--line); border-radius:8px; }
.support strong,.draft summary { font-weight:720; }
.draft summary { cursor:pointer; }
.draft p { margin-top:7px; }
.evidence-source { border-top:1px solid var(--line); padding-top:10px; color:var(--muted); font-size:12px; }
.evidence-source strong { margin-right:4px; color:var(--ink); }
.context,.notes,.tests { margin-top:28px; }
.notes ul { padding-left:19px; margin:6px 0 0; }
.empty,.test-panel { border:1px solid var(--line); background:var(--white); border-radius:12px; padding:17px; }
.test-panel { margin-top:10px; display:flex; gap:12px 22px; justify-content:space-between; align-items:center; flex-wrap:wrap; }
.button { display:inline-block; background:#1e513c; border-radius:7px; color:var(--white); padding:9px 12px; text-decoration:none; font-size:13px; font-weight:720; }
.button:hover { background:#103d2b; }
@media (max-width:820px) {
  .intro { grid-template-columns:1fr; align-items:start; padding-block:28px; gap:18px; }
  .metrics { max-width:550px; border-left:0; padding-left:0; padding-top:12px; border-top:1px solid #c9d5c8; }
  .workspace { grid-template-columns:1fr; }
  .issue-nav { position:static; }
  .issue-nav ol { max-height:214px; }
}
@media (max-width:520px) {
  .sources,.comparison,.pair { grid-template-columns:1fr; }
  .sources > div + div { border-left:0; border-top:1px solid var(--line); }
  .bar { padding-block:10px; }
  .bar nav { gap:6px 12px; }
}
@media print {
  .bar nav,.issue-nav,.button { display:none; }
  .workspace { display:block; }
  .workspace .issue-detail { display:block!important; margin-bottom:12px; break-inside:avoid; }
}
`;

export function renderLinkReport(input: LinkReportInput): string {
  const title = escape(input.title);
  const { copy, design, site, uncertain } = input.coverage;
  const viewport = escape(`${input.viewport.width} × ${input.viewport.height}`);
  const overview = pair(input.overview, true);
  const spec = localFile(input.tests, /\.(cjs|mjs|js|ts)$/i);
  const count = input.findings.length;
  const findings = [...input.findings].sort((a, b) => {
    const importance = (finding: LinkReportFinding) => finding.evidence ? 0 : 1;
    return importance(a) - importance(b);
  });
  const selectedStyles = findings.map((_, index) =>
    `.workspace:has(#issue-${index + 1}:target) .issue-nav a[href="#issue-${index + 1}"]`).join(',\n');
  const overviewSection = overview ? `<section id="page-context" class="context" aria-labelledby="context-title">
    <div class="section-head"><h2 id="context-title">Page comparison</h2><span class="subtle">${viewport} viewport</span></div>
    ${overview}
  </section>` : '';
  const issueSection = count ? `<div class="workspace">
    <nav class="issue-nav" aria-label="Findings"><ol>${findings.map((finding, index) => `<li><a href="#issue-${index + 1}"><span class="item-kind">${escape(kindLabel(finding.kind))}</span><strong>${escape(finding.title)}</strong></a></li>`).join('')}</ol></nav>
    <div>${findings.map((finding, index) => renderIssue(finding, index, overview)).join('')}</div>
  </div>` : '<p class="empty">No differences were confirmed in the checked material.</p>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title} · Design QA Review</title>
<style>${styles}${selectedStyles ? `\n${selectedStyles} { background:#e5efe5; box-shadow:inset 3px 0 #36805b; }` : ''}</style>
</head>
<body>
<a class="skip" href="#findings">Skip to findings</a>
<header class="top">
  <div class="wrap bar">
    <span class="wordmark"><span class="logo" aria-hidden="true">⊞</span> Design QA Review</span>
    <nav aria-label="Report sections"><a href="#findings">Findings</a>${overview ? '<a href="#page-context">Page comparison</a>' : ''}${spec ? '<a href="#playwright">Playwright draft</a>' : ''}</nav>
  </div>
</header>
<div class="hero">
  <div class="wrap intro">
    <div><div class="eyebrow">Release review</div><h1>${title}</h1><p>Approved copy, Figma, and the website in one review.</p></div>
    <dl class="metrics">
      <div><dt class="metric-label">Findings</dt><dd>${count}</dd></div>
      <div><dt class="metric-label">Unmatched</dt><dd>${escape(String(uncertain))}</dd></div>
      <div><dt class="metric-label">Copy entries</dt><dd>${escape(String(copy))}</dd></div>
    </dl>
  </div>
</div>
<main class="wrap">
  <dl class="sources">
    <div><dt>Approved copy</dt><dd>${reference(input.sources.copy, true)}</dd></div>
    <div><dt>Figma design</dt><dd>${reference(input.sources.design, true)} <small>${escape(String(design))} matched</small></dd></div>
    <div><dt>Website</dt><dd>${reference(input.sources.site, true)} <small>${escape(String(site))} matched · ${viewport}</small></dd></div>
  </dl>
  <section id="findings" aria-labelledby="findings-title">
    <div class="section-head"><h2 id="findings-title">Findings</h2>${count ? '<span class="subtle">Select a finding to inspect its evidence.</span>' : ''}</div>
    ${issueSection}
  </section>
  ${overviewSection}
  ${spec ? `<section id="playwright" class="tests" aria-labelledby="tests-title"><h2 id="tests-title">Playwright test draft</h2><div class="test-panel"><p>Review the proposed assertions against your staging page before adding them to CI.</p><a class="button" href="${spec}" download>Save test draft</a></div></section>` : ''}
  ${input.notes.length ? `<section class="notes" aria-labelledby="notes-title"><h2 id="notes-title">Review scope</h2><ul>${input.notes.map(note => `<li>${escape(note)}</li>`).join('')}</ul></section>` : ''}
</main>
</body>
</html>
`.replace(/^[ \t]+$/gm, '');
}
