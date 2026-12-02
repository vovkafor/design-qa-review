import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { arch, platform, totalmem } from 'node:os';
import type { Browser } from 'playwright';
import { capture, checkForm, openBrowser, type FormScenario } from './browser.js';
import { config, form, json } from './config.js';
import { compare, crop, parseCopy, type Snapshot, type Rect } from './core.js';
import { importFigmaFrame } from './figma.js';
import { renderReport } from './report.js';
import { type VisionBenchmarkCase, runVisionBenchmark } from './vision-benchmark.js';
import { reviewVisual } from './vision.js';

const demoViewport = { width: 960, height: 620 };
const demoFile = pathToFileURL(resolve('demo/site.html')).href;
function variant(name: string): string { return `${demoFile}?variant=${name}`; }

type Review = {
  copy: string; markdown: string; design: Snapshot; target: string;
  scenario: FormScenario; dir: string; title: string; synthetic?: boolean; model?: string;
};

async function audit(browser: Browser, input: Review) {
  const started = performance.now();
  const site = await capture(browser, input.target, input.design.viewport, input.synthetic ? 'Synthetic browser page · ' + input.title : undefined);
  const copy = parseCopy(input.markdown, input.copy);
  const { findings, regions } = compare(copy, input.design, site);
  const behavior = await checkForm(browser, input.target, input.design.viewport, input.scenario);
  for (const [i, step] of behavior.steps.entries()) {
    const planned = input.scenario.cases[i]!;
    if (!step.passed) {
      findings.push({ id: `form-${i + 1}`, kind: 'behavior', title: step.name, expected: planned.expected,
        actual: step.detail, source: `${site.source} · ${input.scenario.status}` });
    }
  }
  const evidenceDir = join(input.dir, 'evidence');
  await mkdir(evidenceDir, { recursive: true });
  const a = 'evidence/reference.png';
  const b = 'evidence/browser.png';
  await Promise.all([writeFile(join(input.dir, a), input.design.image), writeFile(join(input.dir, b), site.image)]);
  for (const finding of findings) {
    if (finding.kind !== 'behavior') finding.evidence = { expected: a, actual: b };
  }
  for (const region of regions) {
    const expected = crop(input.design.image, region.design);
    const actual = crop(site.image, region.site);
    const a = `evidence/${region.scope}-reference.png`;
    const b = `evidence/${region.scope}-browser.png`;
    await Promise.all([writeFile(join(input.dir, a), expected), writeFile(join(input.dir, b), actual)]);
    const finding = findings.find(finding => finding.id === region.scope)!;
    finding.evidence = { expected: a, actual: b };
    if (input.model) {
      const review = await reviewVisual({ expected, actual, context: `Marked UI block: ${region.id}` }, input.model);
      finding.review = `${review.kind} · ${review.explanation} (${Math.round(review.elapsedMs)} ms)`;
    }
  }

  const payload = {
    title: input.title,
    source: { copy: input.copy, design: input.design.source, site: site.source },
    viewport: input.design.viewport, findings, behavior,
    summary: { elapsedMs: Math.round(performance.now() - started),
      visualReview: input.model ? `Local Ollama · ${input.model}` : 'Pixel comparison · model review disabled' },
  };
  const drafts = findings.filter(finding => finding.draft).map(finding => {
    const block = input.design.blocks.find(block => finding.id === `site-${finding.kind}-${block.id}` ||
      finding.id === `design-${finding.kind}-${block.id}`);
    return { findingId: finding.id, anchor: block?.source ?? input.design.source, message: finding.draft };
  });
  await Promise.all([
    writeFile(join(input.dir, 'index.html'), renderReport(payload)),
    writeFile(join(input.dir, 'report.json'), JSON.stringify(payload, null, 2) + '\n'),
    writeFile(join(input.dir, 'figma-drafts.json'), JSON.stringify(drafts, null, 2) + '\n'),
  ]);
  return payload;
}

async function demo(browser: Browser, dir: string, model?: string) {
  const copy = 'demo/copy.md';
  const design = await capture(browser, variant('reference'), demoViewport, 'Synthetic reference · Figma export stand-in');
  const scenario = form(await json('demo/form.json'));
  const markdown = await readFile(copy, 'utf8');
  const shared = { copy, markdown, design, scenario, synthetic: true };
  const clean = await audit(browser, { ...shared, dir: join(dir, 'clean'), target: variant('reference'), title: 'Orbit Notes · Baseline' });
  const candidate = await audit(browser, { ...shared, dir: join(dir, 'candidate'), target: variant('defect'), title: 'Orbit Notes · Release candidate', model });
  const known = ['site-copy-headline', 'site-missing-notice', 'site-order-sequence', 'site-geometry-details',
    'site-geometry-coverage', 'site-geometry-cta', 'site-visual-signal', 'form-2'];
  const observed = candidate.findings.map(finding => finding.id);
  const passed = clean.findings.length === 0 && known.length === observed.length && known.every(id => observed.includes(id));
  await writeFile(join(dir, 'evaluation.json'), JSON.stringify({
    expectedFindingIds: known, observedFindingIds: observed, cleanFindings: clean.findings.length,
    localTimingsMs: { baseline: clean.summary.elapsedMs, candidate: candidate.summary.elapsedMs }, passed,
  }, null, 2) + '\n');
  console.log(`Baseline: ${clean.findings.length} findings. Candidate: ${observed.length} findings.`);
  if (!passed) throw new Error('Synthetic findings differed from the checked-in labels; see evaluation.json.');
}

function signalRect(snapshot: Snapshot): Rect {
  const rect = snapshot.blocks.find(block => block.id === 'signal')?.rect;
  if (!rect) throw new Error('Signal region missing from the benchmark fixture.');
  return rect;
}

async function benchmark(browser: Browser, path: string, model?: string) {
  const reference = await capture(browser, variant('reference'), demoViewport);
  const items = [
    { id: 'clean', variant: 'reference', label: 'same' },
    { id: 'purple', variant: 'purple', label: 'difference' },
    { id: 'amber', variant: 'amber', label: 'difference' },
    { id: 'outline', variant: 'outline', label: 'difference' },
  ] as const;
  const cases: VisionBenchmarkCase[] = [];
  for (const item of items) {
    const candidate = await capture(browser, variant(item.variant), demoViewport);
    const context = 'Compare the region labeled Release signal.';
    cases.push({ id: item.id, label: item.label,
      full: { expected: reference.image, actual: candidate.image, context },
      crop: { expected: crop(reference.image, signalRect(reference)), actual: crop(candidate.image, signalRect(candidate)), context },
    });
  }
  const result = await runVisionBenchmark(cases, { model });
  const output = { runtime: { node: process.version, platform: platform(), arch: arch(),
    memoryGiB: totalmem() / (1024 ** 3), chromium: browser.version() },
    viewport: demoViewport, ...result };
  await mkdir(resolve(path, '..'), { recursive: true });
  await writeFile(path, JSON.stringify(output, null, 2) + '\n');
  console.log(JSON.stringify(result.modes, null, 2));
}

async function main(): Promise<void> {
  const [command, arg, output, ...extra] = process.argv.slice(2);
  const model = process.env.DESIGN_QA_MODEL || undefined;
  if (command === 'export-figma') {
    if (!arg || !output || extra.length > 1) throw new Error('Usage: export-figma <file-key> <node-id> [output-dir]');
    const token = process.env.FIGMA_TOKEN;
    if (!token) throw new Error('Set FIGMA_TOKEN with file_content:read to export a Figma frame.');
    const destination = resolve(extra[0] ?? 'out/figma');
    const { image, ...metadata } = await importFigmaFrame({ fileKey: arg, nodeId: output, token });
    await mkdir(destination, { recursive: true });
    await writeFile(join(destination, 'frame.png'), image);
    await writeFile(join(destination, 'frame.json'), JSON.stringify({ ...metadata, image: 'frame.png' }, null, 2) + '\n');
    console.log(join(destination, 'frame.json'));
    return;
  }
  if (!command || !['demo', 'review', 'benchmark'].includes(command) || extra.length ||
    (command !== 'review' && output) || (command === 'review' && !arg)) {
    throw new Error('Usage: demo [output-dir] | review <config.json> [output-dir] | benchmark [output.json]');
  }
  const destination = resolve(command === 'review' ? output ?? 'out/review' : arg ?? (command === 'demo' ? 'out/demo' : 'out/vision-benchmark.json'));
  if (command === 'review') await access(arg!);
  const browser = await openBrowser();
  try {
    if (command === 'demo') await demo(browser, destination, model);
    if (command === 'benchmark') await benchmark(browser, destination, model);
    if (command === 'review') {
      const setup = await config(arg!);
      const result = await audit(browser, { ...setup, dir: destination, title: 'Design QA Review', model });
      console.log(`${result.findings.length} findings.`);
      if (result.findings.length) process.exitCode = 2;
    }
    console.log(destination);
  } finally { await browser.close(); }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Review failed.');
  process.exitCode = 1;
});
