import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFigmaLink } from '../src/figma.js';
import { layoutIssues, pageUrl } from '../src/link-review.js';
import type { CopyMatch } from '../src/matching.js';

function pair(id: string, x: number, y: number, dx: number, dy: number): CopyMatch {
  const copy = { id, text: `Approved ${id}`, source: 'CopyDoc' };
  const design = { id, text: copy.text, rect: {x,y,width:90,height:18}, source: 'Figma' };
  const site = { ...design, rect: { ...design.rect, x: x + dx, y: y + dy }, source: 'Website' };
  return { copy, design, site };
}

test('direct links preserve the selected Figma node and reject misleading hosts', () => {
  assert.deepEqual(parseFigmaLink('https://www.figma.com/design/Example/Design?node-id=107-4531&t=context'),
    {fileKey:'Example',nodeId:'107:4531'});
  assert.throws(() => parseFigmaLink('https://www.figma.com.example.com/design/Example?node-id=1-2'));
  assert.throws(() => parseFigmaLink('https://www.figma.com/design/Example'));
  assert.equal(pageUrl('http://127.0.0.1:8000/preview').pathname,'/preview');
  assert.throws(() => pageUrl('file:///etc/passwd'));
  assert.throws(() => pageUrl('https://account:secret@example.com'));
});

test('layout comparison compensates for a shared page offset and retains a local outlier', () => {
  const stable = [pair('a', 50, 80, 11, 70), pair('b', 200, 130, 11, 70), pair('c', 400, 180, 11, 70)];
  assert.deepEqual(layoutIssues(stable), []);
  const [issue] = layoutIssues([...stable, pair('d', 610, 180, 63, 107)]);
  assert.match(issue!.finding.title, /52 px right and 37 px down/);
  assert.match(issue!.finding.expected, /x = 621 px, y = 250 px/);
  assert.match(issue!.finding.actual, /x = 673 px, y = 287 px/);
});

test('layout comparison leaves inconsistent viewports unresolved', () => {
  assert.deepEqual(layoutIssues([pair('a', 50, 80, 0, 0), pair('b', 200, 130, 55, 70), pair('c', 400, 180, 100, 130)]), []);
});
