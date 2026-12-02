import { pathToFileURL } from 'node:url';
import { join, resolve } from 'node:path';
import { capturePageText, openBrowser } from './browser.js';
import type { CopyLine } from './core.js';
import { writeLinkReview } from './link-review.js';

const width = 1040;
const height = 720;
const preview = pathToFileURL(resolve('demo/launch.html')).href;
const lines = [
  'Make more room for the outdoors.',
  'Plan quieter weekends with trail notes, packing lists and maps that work offline.',
  'Get early access',
  'Built for a longer weekend.',
  'Follow better trails.',
  'Pack what you need.',
  'Take your maps offline.',
  'Made for weekends away.',
].map((text, index): CopyLine => ({ id: `approved-${index + 1}`, text, source: 'Northline CopyDoc · approved line ' + (index + 1) }));

const browser = await openBrowser();
try {
  const viewport = { width, height };
  const [design, site, clean] = await Promise.all([
    capturePageText(browser, preview + '?variant=figma', viewport, 'Northline · Figma reference fixture'),
    capturePageText(browser, preview + '?variant=defect', viewport, 'Northline · release preview fixture'),
    capturePageText(browser, preview, viewport, 'Northline · corrected page fixture'),
  ]);
  const output = resolve(process.argv[2] ?? 'out/launch-demo');
  const copy = { lines, source: 'Northline · Google Docs fixture' };
  const report = await writeLinkReview({ copy, design, site, output: join(output, 'candidate'), title: 'Northline launch page' });
  const cleanReport = await writeLinkReview({
    copy, design: { ...clean, source: 'Northline · approved Figma baseline fixture' }, site: clean,
    output: join(output, 'clean'), title: 'Northline launch page · corrected',
  });
  const expected = ['layout-approved-7', 'design-copy-approved-2', 'site-copy-approved-3', 'site-missing-approved-8'];
  const observed = report.findings.map(finding => finding.id);
  if (cleanReport.findings.length || expected.length !== observed.length || !expected.every(id => observed.includes(id))) {
    throw new Error(`Showcase assertions failed: ${observed.join(', ')}; clean: ${cleanReport.findings.length}`);
  }
  console.log(`Northline: ${observed.length} expected findings; corrected run: ${cleanReport.findings.length}.`);
  console.log(output);
} finally { await browser.close(); }
