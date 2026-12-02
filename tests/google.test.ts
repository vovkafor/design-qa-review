import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGoogleDocsLink, readGoogleCopy } from '../src/google.js';

const link = 'https://docs.google.com/document/d/test-doc/edit?tab=t.copy&usp=sharing#heading=h.launch';
const canonical = 'https://docs.google.com/document/d/test-doc/edit?tab=t.copy#heading=h.launch';

function paragraph(startIndex: number, fragments: string[], headingId?: string, level = 2) {
  return { startIndex, paragraph: {
    elements: fragments.map(content => ({ textRun: { content } })),
    ...(headingId ? { paragraphStyle: { headingId, namedStyleType: `HEADING_${level}` } } : {}),
  } };
}

function doc(content: unknown[]) {
  return { tabs: [{
    tabProperties: { tabId: 't.main' },
    documentTab: { body: { content: [paragraph(1, ['Other tab\n'])] } },
    childTabs: [{ tabProperties: { tabId: 't.copy' }, documentTab: { body: { content } } }],
  }] };
}

test('accepts a Docs tab and heading, and rejects look-alike hosts and bookmark scope', () => {
  assert.deepEqual(parseGoogleDocsLink(link), { documentId: 'test-doc', tabId: 't.copy', headingId: 'h.launch' });
  assert.deepEqual(parseGoogleDocsLink('https://docs.google.com/document/u/2/d/test-doc/edit'), {
    documentId: 'test-doc', tabId: undefined, headingId: undefined,
  });
  assert.throws(() => parseGoogleDocsLink('https://docs.google.com.example.org/document/d/test-doc/edit'), /Google Docs document link/);
  assert.throws(() => parseGoogleDocsLink('https://docs.google.com/document/d/test-doc/edit#bookmark=id.x'), /bookmark/);
});

test('imports paragraph runs, lists and table cells in the linked nested tab only', async t => {
  const table = { table: { tableRows: [{ tableCells: [
    { content: [paragraph(46, ['Starter'])] },
    { content: [paragraph(51, ['Explore plans\n'])] },
  ] }] } };
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    assert.equal(url.origin, 'https://docs.googleapis.com');
    assert.equal(url.pathname, '/v1/documents/test-doc');
    assert.equal(url.searchParams.get('suggestionsViewMode'), 'PREVIEW_WITHOUT_SUGGESTIONS');
    assert.equal(url.searchParams.get('includeTabsContent'), 'true');
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer read-only-test-token');
    assert.equal(options.redirect, 'error');
    return Response.json(doc([
      paragraph(1, ['Private notes\n'], 'h.notes', 2),
      paragraph(9, ['Launch day\n'], 'h.launch', 2),
      { startIndex: 21, paragraph: { bullet: { listId: 'list-one' }, elements: [
        { textRun: { content: 'Say ' } }, { textRun: { content: 'hello.\n' } },
      ] } },
      paragraph(29, ['Pricing\n'], 'h.pricing', 3),
      table,
      paragraph(60, ['FAQ\n'], 'h.faq', 2),
      paragraph(80, ['Another section\n']),
    ]));
  });
  const result = await readGoogleCopy(link, 'read-only-test-token');
  assert.equal(result.source, canonical);
  assert.deepEqual(result.lines.map(line => line.text), ['Launch day', 'Say hello.', 'Pricing', 'Starter', 'Explore plans']);
  assert.equal(result.lines[1]?.source, canonical);
  assert.equal(result.lines[4]?.source, canonical.replace('h.launch', 'h.pricing'));
  assert.equal(new Set(result.lines.map(line => line.id)).size, result.lines.length);
});

test('defaults to the first tab and does not silently broaden invalid scoped links', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json(doc([paragraph(12, ['Copy\n'])])));
  const result = await readGoogleCopy('https://docs.google.com/document/d/test-doc/edit', 'read-only-token');
  assert.deepEqual(result.lines.map(line => line.text), ['Other tab']);
  assert.match(result.source, /tab=t\.main$/);
  await assert.rejects(readGoogleCopy(link.replace('t.copy', 't.unknown'), 'read-only-token'), /linked tab was not found/);
  await assert.rejects(readGoogleCopy(link, 'read-only-token'), /linked heading was not found/);
});

test('reports missing access without exposing server error payloads', async t => {
  const api = t.mock.method(globalThis, 'fetch', async () => new Response('sensitive response', { status: 403 }));
  await assert.rejects(readGoogleCopy(link, ''), /Set GOOGLE_DOCS_TOKEN/);
  assert.equal(api.mock.calls.length, 0);
  await assert.rejects(readGoogleCopy(link, 'read-only-token'), error =>
    error instanceof Error && error.message.includes('documents.readonly') && !error.message.includes('sensitive response'));
});
