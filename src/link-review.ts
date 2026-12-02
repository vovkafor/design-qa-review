import { mkdir, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { capturePageText, openBrowser } from './browser.js';
import { normalize, type CopyLine, type Finding, type Rect, type Snapshot } from './core.js';
import { importFigmaFrame, parseFigmaLink } from './figma.js';
import { readGoogleCopy } from './google.js';
import { renderLinkReport, type LinkReportInput } from './link-report.js';
import { matchCopy, type CopyMatch } from './matching.js';
import { reviewVisual } from './vision.js';

type ApprovedCopy = { source: string; lines: CopyLine[] };
type ReviewData = { copy: ApprovedCopy; design: Snapshot; site?: Snapshot; output: string; title?: string };
type LayoutIssue = { finding: Finding; pair: CopyMatch };

export function pageUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Paste the URL of the page to review.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) {
    throw new Error('Use an HTTPS page URL or a local HTTP preview without embedded credentials.');
  }
  return url;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i]! : (sorted[i - 1]! + sorted[i]!) / 2;
}

export function layoutIssues(matches: CopyMatch[]): LayoutIssue[] {
  const anchors = matches.flatMap(pair => {
    if (!pair.design || !pair.site || normalize(pair.design.text) !== normalize(pair.site.text)) return [];
    return [{ pair, design: pair.design, site: pair.site }];
  });
  if (anchors.length < 3) return [];
  const axes = ['x', 'y'] as const;
  const baselines = axes.flatMap(axis => {
    const offsets = anchors.map(anchor => anchor.site.rect[axis] - anchor.design.rect[axis]);
    const offset = median(offsets);
    const stable = offsets.filter(value => Math.abs(value - offset) <= 8).length;
    return stable >= 2 && stable / anchors.length >= 0.6 ? [{ axis, offset }] : [];
  });
  return anchors.flatMap(anchor => {
    const shifted = baselines.flatMap(({ axis, offset }) => {
      const expected = anchor.design.rect[axis] + offset;
      const actual = anchor.site.rect[axis];
      const delta = actual - expected;
      if (Math.abs(delta) < (axis === 'x' ? 24 : 32)) return [];
      const direction = axis === 'x' ? (delta > 0 ? 'right' : 'left') : (delta > 0 ? 'down' : 'up');
      return [{ axis, expected, actual, direction, distance: Math.round(Math.abs(delta)) }];
    });
    if (!shifted.length) return [];
    const name = normalize(anchor.pair.copy.text).slice(0, 55);
    const title = `“${name}” is shifted ${shifted.map(move => `${move.distance} px ${move.direction}`).join(' and ')}`;
    const point = (field: 'expected' | 'actual') => shifted.map(move => `${move.axis} = ${Math.round(move[field])} px`).join(', ');
    const expected = `Text starts at ${point('expected')} after aligning the page to Figma.`;
    const actual = `Text starts at ${point('actual')} in the browser.`;
    const source = `${anchor.design.source} → ${anchor.site.source}`;
    return [{ pair: anchor.pair, finding: {
      id: `layout-${anchor.pair.copy.id}`, kind: 'geometry' as const, title, expected, actual, source,
      draft: `Align “${name}” with the approved frame. ${actual} ${expected}`,
    } }];
  });
}

function clamp(value: number, min: number, max: number): number { return Math.max(min, Math.min(max, value)); }

function cropContext(png: PNG, rect: Rect, accent: number[], other: Rect): Buffer | undefined {
  if (rect.x >= png.width || rect.y >= png.height || rect.x + rect.width < 0 || rect.y + rect.height < 0) return;
  const left = clamp(Math.floor(Math.min(rect.x, other.x) - 28), 0, png.width - 1);
  const right = clamp(Math.ceil(Math.max(rect.x + Math.min(rect.width, 650), other.x + Math.min(other.width, 650)) + 38), left + 1, png.width);
  const nearby = Math.abs(rect.y - other.y) <= 150;
  const top = clamp(Math.floor((nearby ? Math.min(rect.y, other.y) : rect.y) - 65), 0, png.height - 1);
  const bottom = clamp(Math.ceil((nearby ? Math.max(rect.y, other.y) : rect.y) + Math.min(rect.height, 260) + 74), top + 1, png.height);
  const output = new PNG({ width: right - left, height: bottom - top });
  PNG.bitblt(png, output, left, top, output.width, output.height, 0, 0);
  const x1 = clamp(Math.floor(rect.x - left - 7), 0, output.width - 1);
  const y1 = clamp(Math.floor(rect.y - top - 5), 0, output.height - 1);
  const x2 = clamp(Math.ceil(rect.x - left + rect.width + 7), x1, output.width - 1);
  const y2 = clamp(Math.ceil(rect.y - top + rect.height + 5), y1, output.height - 1);
  for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) {
    if (x - x1 < 2 || x2 - x < 2 || y - y1 < 2 || y2 - y < 2) output.data.set(accent, (y * output.width + x) * 4);
  }
  return PNG.sync.write(output);
}

function regressionCases(matches: CopyMatch[], findings: Finding[]) {
  const ids = new Set(findings.filter(finding => ['copy', 'missing'].includes(finding.kind)).map(finding => finding.id));
  return matches.flatMap(({ copy, design, site }) => {
    if (!ids.has(`site-copy-${copy.id}`) && !ids.has(`site-missing-${copy.id}`) &&
        !(ids.has(`design-copy-${copy.id}`) && site && normalize(site.text) === normalize(design?.text ?? ''))) return [];
    return [{ expected: normalize(copy.text), stale: site && normalize(site.text) !== normalize(copy.text) ? normalize(site.text) : undefined }];
  });
}

export function makeRegressionSpec(cases: ReturnType<typeof regressionCases>, width: number, height: number): string {
  return `import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Set REVIEW_URL to the preview under test.
const target = process.env.REVIEW_URL;
assert.ok(target, 'Set REVIEW_URL to the page under test');
const cases = ${JSON.stringify(cases, null, 2)};
let browser;
let page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: ${width}, height: ${height} } });
  await page.goto(target, { waitUntil: 'load', timeout: 20000 });
});
after(async () => { await browser?.close(); });

for (const { expected, stale } of cases) {
  test('Approved copy: ' + expected, async () => {
    const approved = page.getByText(expected, { exact: true }).filter({ visible: true }).first();
    await approved.waitFor({ state: 'visible', timeout: 3000 });
    if (stale) {
      const outdated = page.getByText(stale, { exact: true }).filter({ visible: true });
      assert.equal(await outdated.count(), 0, 'Outdated copy still visible');
    }
  });
}
`;
}

export async function writeLinkReview(data: ReviewData): Promise<LinkReportInput> {
  if (data.copy.lines.length > 240) throw new Error('Select a smaller CopyDoc section (up to 240 paragraphs).');
  const { matches, findings, uncertain } = matchCopy(data.copy.lines, data.design.blocks, data.site?.blocks ?? []);
  const layout = data.site ? layoutIssues(matches) : [];
  const evidence = new Map<string, CopyMatch>(layout.map(item => [item.finding.id, item.pair]));
  for (const match of matches) {
    evidence.set(`site-copy-${match.copy.id}`, match);
  }
  const all = [...layout.map(item => item.finding), ...findings];
  await mkdir(join(data.output, 'evidence'), { recursive: true });
  await writeFile(join(data.output, 'evidence/figma.png'), data.design.image);
  if (data.site) {
    await writeFile(join(data.output, 'evidence/website.png'), data.site.image);
    const designPng = PNG.sync.read(data.design.image);
    const sitePng = PNG.sync.read(data.site.image);
    for (const [i, finding] of all.entries()) {
      const pair = evidence.get(finding.id);
      if (!pair?.design || !pair.site || (finding.kind === 'copy' && normalize(pair.design.text) !== finding.expected)) continue;
      const left = cropContext(designPng, pair.design.rect, [5, 110, 96, 255], pair.site.rect);
      const right = cropContext(sitePng, pair.site.rect, [218, 60, 34, 255], pair.design.rect);
      if (!left || !right) continue;
      const expected = `evidence/issue-${i + 1}-figma.png`;
      const actual = `evidence/issue-${i + 1}-site.png`;
      await Promise.all([writeFile(join(data.output, expected), left), writeFile(join(data.output, actual), right)]);
      finding.evidence = { expected, actual };
      const model = process.env.DESIGN_QA_MODEL;
      if (model && finding.kind === 'geometry') {
        const result = await reviewVisual({ expected: left, actual: right, context: finding.title }, model);
        finding.review = `Local model (${result.kind}): ${result.explanation}`;
      }
    }
  }
  const cases = data.site ? regressionCases(matches, findings) : [];
  const tests = cases.length ? 'regression.test.mjs' : undefined;
  if (tests && data.site) await writeFile(join(data.output, tests), makeRegressionSpec(cases, data.site.viewport.width, data.site.viewport.height));
  const designMatched = matches.filter(pair => pair.design).length;
  const siteMatched = matches.filter(pair => pair.site).length;
  const report: LinkReportInput = {
    title: data.title ?? 'Release review',
    sources: { copy: data.copy.source, design: data.design.source, site: data.site?.source ?? 'Website not supplied' },
    viewport: data.site?.viewport ?? data.design.viewport,
    coverage: { copy: matches.length, design: designMatched, site: siteMatched, uncertain: data.site ? uncertain : matches.length - designMatched },
    findings: all, tests,
    overview: data.site ? { expected: 'evidence/figma.png', actual: 'evidence/website.png' } : undefined,
    notes: [
      'Coverage counts visible text aligned with the approved copy. Repeated or weak matches require human review.',
      'Layout checks compare text anchors at the Figma frame width. The report highlights position outliers where other matched anchors agree.',
      'Generated browser tests check the reported copy on a preview you choose. Report URLs can contain private information.',
    ],
  };
  await Promise.all([
    writeFile(join(data.output, 'index.html'), renderLinkReport(report)),
    writeFile(join(data.output, 'report.json'), JSON.stringify(report, null, 2) + '\n'),
  ]);
  return report;
}

async function googleToken(): Promise<string | undefined> {
  if (process.env.GOOGLE_DOCS_TOKEN || process.env.GOOGLE_DOCS_USE_ADC !== '1') return process.env.GOOGLE_DOCS_TOKEN;
  try {
    const { stdout } = await promisify(execFile)('gcloud', ['auth', 'application-default', 'print-access-token'],
      { timeout: 20_000, maxBuffer: 16_000 });
    return stdout.trim();
  } catch {
    throw new Error('Google sign-in is unavailable. Check your gcloud application-default login or set GOOGLE_DOCS_TOKEN.');
  }
}

export async function runLinkReview(input: { copy: string; design: string; site?: string; output: string }): Promise<LinkReportInput> {
  const identifiers = parseFigmaLink(input.design);
  const website = input.site?.trim() ? pageUrl(input.site).href : undefined;
  const token = process.env.FIGMA_TOKEN;
  if (!token) throw new Error('Set FIGMA_TOKEN with file_content:read before reviewing a Figma link.');
  const [copy, design] = await Promise.all([
    googleToken().then(token => readGoogleCopy(input.copy, token)),
    importFigmaFrame({ ...identifiers, token, mode: 'text' }),
  ]);
  if (!website) return writeLinkReview({ copy, design, output: input.output });
  const browser = await openBrowser();
  try {
    const site = await capturePageText(browser, website, { width: design.viewport.width, height: Math.min(900, design.viewport.height) });
    return await writeLinkReview({ copy, design, site, output: input.output });
  } finally { await browser.close(); }
}
