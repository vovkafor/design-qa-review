import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Block, CopyLine } from '../src/core.js';
import { matchCopy } from '../src/matching.js';

const line = (id: string, text: string): CopyLine => ({ id, text, source: `https://docs.google.com/document/d/demo/edit?tab=t.2#heading=h.${id}` });
const block = (stage: 'figma' | 'site', id: string, text: string): Block => ({
  id, text, source: stage === 'figma'
    ? `https://www.figma.com/design/demo?node-id=1-${id}`
    : `https://staging.example.test/sale#${id}`,
  rect: { x: 10, y: 10, width: 20, height: 20 },
});

test('aligns exact copy without shared IDs, independent of visual order', () => {
  const lines = [line('headline', 'See all November deals'), line('details', 'Shipping is free on orders over $50.')];
  const design = [block('figma', '1', lines[0]!.text), block('figma', '2', lines[1]!.text)];
  const site = [block('site', 'terms', lines[1]!.text), block('site', 'november', lines[0]!.text)];
  const review = matchCopy(lines, design, site);
  assert.equal(review.uncertain, 0);
  assert.deepEqual(review.findings, []);
  assert.deepEqual(review.matches.map(({ copy, design, site }) => [copy.id, design?.id, site?.id]),
    [['headline', '1', 'november'], ['details', '2', 'terms']]);
});

test('identifies independent design and site text drift and preserves source anchors', () => {
  const expected = 'Shipping is free on orders over $50.';
  const design = block('figma', '1', 'Shipping is free on orders over $75.');
  const site = block('site', 'terms', 'Shipping is free on orders over $35.');
  const result = matchCopy([line('details', expected)], [design], [site]);
  assert.deepEqual(result.findings.map(({ id, actual }) => [id, actual]), [
    ['design-copy-details', design.text], ['site-copy-details', site.text],
  ]);
  assert.match(result.findings[1]!.source, /#heading=h.details.*node-id=1-1.*#terms/);
  assert.match(result.findings[1]!.draft!, /Update the website text to the approved copy/);
});

test('reports shared drift as one finding and gives both edit locations', () => {
  const expected = 'Save 30% through Tuesday.';
  const actual = 'Save 20% through Tuesday.';
  const result = matchCopy([line('sale', expected)], [block('figma', '1', actual)], [block('site', 'sale', actual)]);
  assert.equal(result.findings.length, 1);
  assert.match(result.findings[0]!.title, /Figma and the website/);
  assert.match(result.findings[0]!.source, /#sale/);
});

test('does not turn duplicate ambiguity or unrelated copy into design bugs', () => {
  const repeated = line('cta', 'See all November deals');
  const guidance = line('other', 'Internal note for localization');
  const result = matchCopy([repeated, guidance], [block('figma', '1', repeated.text)],
    [block('site', 'header', repeated.text), block('site', 'footer', repeated.text)]);
  assert.equal(result.uncertain, 2);
  assert.equal(result.matches[0]?.site, undefined);
  assert.deepEqual(result.findings, []);
});

test('reports absent design-backed copy only for a nonempty, nonambiguous page capture', () => {
  const lines = [line('cta', 'Buy now'), line('terms', 'Some restrictions apply at checkout.')];
  const design = [block('figma', '1', lines[0]!.text), block('figma', '2', lines[1]!.text)];
  const result = matchCopy(lines, design, [block('site', 'promo', 'Buy new')]);
  assert.deepEqual(result.findings.map(item => item.id), ['site-missing-terms']);
  assert.equal(matchCopy(lines, design, []).findings.length, 0);
});

test('leaves two similarly plausible replacements unresolved', () => {
  const expected = line('delivery', 'Delivery is free on order totals over $50.');
  const result = matchCopy([expected], [block('figma', '1', expected.text)],
    [block('site', 'promo', 'Delivery is free on order totals over $60.'),
      block('site', 'details', 'Delivery is free on order totals over $70.')]);
  assert.equal(result.matches[0]?.site, undefined);
  assert.equal(result.uncertain, 1);
  assert.deepEqual(result.findings, []);
});
