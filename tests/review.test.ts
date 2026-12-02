import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { compare, crop, parseCopy, type Snapshot } from '../src/core.js';
import { renderReport } from '../src/report.js';
import { reviewVisual } from '../src/vision.js';

function snapshot(text = 'Approved text', color = [0, 120, 20], x = 0): Snapshot {
  const image = new PNG({ width: 30, height: 20 });
  for (let i = 0; i < image.data.length; i += 4) image.data.set([...color, 255], i);
  return {
    source: 'fixture', viewport: { width: 30, height: 20 }, image: PNG.sync.write(image),
    blocks: [{ id: 'signal', text, source: 'tag:signal', rect: { x, y: 0, width: 20, height: 16 } }],
  };
}
const copy = parseCopy('# Approved copy\n- signal: Approved text\n', 'copy.md');

test('CopyDoc preserves line references and rejects duplicate ids', () => {
  assert.equal(copy[0]?.source, 'copy.md:2');
  assert.throws(() => parseCopy('- item: One\n- item: Two', 'copy.md'), /copy.md:2/);
});
test('matched baseline has no findings and text drift is attributed to its stage', () => {
  const design = snapshot();
  assert.deepEqual(compare(copy, design, snapshot()).findings, []);
  const found = compare(copy, design, snapshot('Aproved text')).findings;
  assert.deepEqual(found.map(item => item.id), ['site-copy-signal']);
  assert.match(found[0]!.source, /copy\.md:2/);
});
test('pixel and geometry evidence remain separate and crops preserve pixels', () => {
  const design = snapshot();
  const actual = snapshot('Approved text', [160, 0, 50], 6);
  const result = compare(copy, design, actual);
  assert.deepEqual(result.findings.map(item => item.kind), ['geometry', 'visual']);
  assert.equal(result.regions[0]?.pixels, 1);
  const png = PNG.sync.read(crop(actual.image, result.regions[0]!.site));
  assert.deepEqual([png.width, png.height, ...png.data.subarray(0, 4)], [20, 16, 160, 0, 50, 255]);
});
test('rejects screenshots that do not match the reference viewport', () => {
  const design = snapshot();
  design.viewport.width++;
  assert.throws(() => compare(copy, design, snapshot()), /declared viewport/);
});
test('report escapes HTML and only links safe screenshot paths', () => {
  const html = renderReport({
    title: '<script>alert(1)</script>', source: { copy: 'demo.md', design: 'https://www.figma.com/design/a?node-id=1-2', site: 'javascript:alert(1)' },
    viewport: { width: 30, height: 20 }, summary: { elapsedMs: 3, visualReview: 'disabled' },
    behavior: { passed: true, steps: [] },
    findings: [{ id: 'x', kind: 'visual', title: 'Test', expected: 'Green', actual: 'Red',
      source: 'https://www.figma.com/design/a?node-id=1-2 → page', evidence: { expected: 'evidence/../bad.png', actual: 'evidence/valid.png' } }],
  });
  assert.doesNotMatch(html, /<script>|src="evidence\/|href="javascript:/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /href="https:\/\/www\.figma\.com\/design\/a\?node-id=1-2"/);
});
test('Ollama review stays on loopback and treats invalid output as uncertain', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body as string);
    assert.deepEqual(body.messages[1].images, ['YQ==', 'Yg==']);
    return new Response(JSON.stringify({ message: { content: 'an invalid response' } }));
  });
  const result = await reviewVisual({ expected: Buffer.from('a'), actual: Buffer.from('b'), context: 'test' });
  assert.equal(result.kind, 'uncertain');
  assert.match(result.explanation, /valid visual review/);
});
