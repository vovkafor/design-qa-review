import { normalize, type CopyLine } from './core.js';

type CopyDoc = { source: string; lines: CopyLine[] };
type DocsLink = { documentId: string; tabId?: string; headingId?: string };
type Paragraph = { text: string; startIndex?: number; headingId?: string; depth?: number };

const id = /^[a-zA-Z0-9_.-]{1,256}$/;
const maxResponseBytes = 16 * 1024 * 1024;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function googleLink({ documentId, tabId, headingId }: DocsLink): string {
  const url = new URL(`https://docs.google.com/document/d/${documentId}/edit`);
  if (tabId) url.searchParams.set('tab', tabId);
  if (headingId) url.hash = `heading=${headingId}`;
  return url.href;
}

export function parseGoogleDocsLink(link: string): DocsLink {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new Error('Provide a Google Docs document link.');
  }
  const documentId = /^\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{1,256})(?:\/|$)/.exec(url.pathname)?.[1];
  if (url.origin !== 'https://docs.google.com' || url.username || url.password || !documentId) {
    throw new Error('Provide a Google Docs document link (docs.google.com/document/d/…).');
  }
  const fragment = new URLSearchParams(url.hash.slice(1));
  if (fragment.has('bookmark')) {
    throw new Error('Google Docs bookmark links are unsupported. Use a tab or heading link.');
  }
  const tabId = url.searchParams.get('tab') ?? undefined;
  const headingId = fragment.get('heading') ?? undefined;
  if ((tabId !== undefined && !id.test(tabId)) || (headingId !== undefined && !id.test(headingId))) {
    throw new Error('The Google Docs link has an invalid tab or heading identifier.');
  }
  return { documentId, tabId, headingId };
}

function findTab(tabs: unknown[], tabId: string): Record<string, unknown> | undefined {
  for (const value of tabs) {
    const tab = record(value);
    if (record(tab?.tabProperties)?.tabId === tabId) return tab;
    const child = findTab(list(tab?.childTabs), tabId);
    if (child) return child;
  }
}

function headingDepth(style: unknown, headingId?: string): number | undefined {
  if (style === 'TITLE') return 0;
  if (typeof style === 'string') {
    const match = /^HEADING_([1-6])$/.exec(style);
    if (match) return Number(match[1]);
  }
  return headingId ? 7 : undefined;
}

function readParagraphs(content: unknown[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  function visit(elements: unknown[]) {
    for (const value of elements) {
      const element = record(value);
      const paragraph = record(element?.paragraph);
      if (paragraph) {
        const text = list(paragraph.elements).map(value => {
          const run = record(record(value)?.textRun);
          return typeof run?.content === 'string' ? run.content : '';
        }).join('');
        const style = record(paragraph.paragraphStyle);
        const headingId = typeof style?.headingId === 'string' && id.test(style.headingId) ? style.headingId : undefined;
        const startIndex = typeof element?.startIndex === 'number' && Number.isSafeInteger(element.startIndex) && element.startIndex >= 0
          ? element.startIndex : undefined;
        paragraphs.push({ text, startIndex, headingId, depth: headingDepth(style?.namedStyleType, headingId) });
      }
      for (const value of list(record(element?.table)?.tableRows)) {
        for (const cell of list(record(value)?.tableCells)) {
          visit(list(record(cell)?.content));
        }
      }
    }
  }
  visit(content);
  return paragraphs;
}

function selectSection(paragraphs: Paragraph[], headingId?: string): Paragraph[] {
  if (!headingId) return paragraphs;
  const start = paragraphs.findIndex(paragraph => paragraph.headingId === headingId);
  if (start === -1) {
    throw new Error('The linked heading was not found on the selected Google Docs tab. Copy a new heading link.');
  }
  const depth = paragraphs[start]!.depth ?? 7;
  const next = paragraphs.findIndex((paragraph, index) => index > start && paragraph.depth !== undefined && paragraph.depth <= depth);
  return paragraphs.slice(start, next === -1 ? undefined : next);
}

async function readDocument(documentId: string, token: string): Promise<Record<string, unknown>> {
  const url = new URL(`https://docs.googleapis.com/v1/documents/${documentId}`);
  url.searchParams.set('includeTabsContent', 'true');
  url.searchParams.set('suggestionsViewMode', 'PREVIEW_WITHOUT_SUGGESTIONS');
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new Error('Could not reach the Google Docs API.');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401) throw new Error('Google Docs rejected GOOGLE_DOCS_TOKEN. Get a fresh access token.');
    if (response.status === 403 || response.status === 404) {
      throw new Error('Google Docs could not open this document. Check that the token has the documents.readonly scope, the Docs API is enabled, and its account can open the link.');
    }
    if (response.status === 429) throw new Error('The Google Docs API reached its request limit. Try again later.');
    throw new Error(`Google Docs API returned HTTP ${response.status}.`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResponseBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error('The Google Docs document exceeds the 16 MiB import limit.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const document = record(JSON.parse(Buffer.concat(chunks, size).toString('utf8')));
    if (document) return document;
  } catch {
    // Report an invalid document without exposing the response body.
  }
  throw new Error('Google Docs API returned an invalid document.');
}

/** Imports visible paragraph/list text, keeping tab and section evidence links. */
export async function readGoogleCopy(link: string, token = process.env.GOOGLE_DOCS_TOKEN): Promise<CopyDoc> {
  const scope = parseGoogleDocsLink(link);
  if (!token?.trim()) {
    throw new Error('Set GOOGLE_DOCS_TOKEN to an OAuth access token with the Google Docs documents.readonly scope.');
  }
  token = token.trim();
  if (!/^[a-zA-Z0-9_~+./=-]+$/.test(token)) throw new Error('GOOGLE_DOCS_TOKEN is not a valid OAuth bearer token.');
  const document = await readDocument(scope.documentId, token);
  const tabs = list(document.tabs);
  const tab = scope.tabId ? findTab(tabs, scope.tabId) : record(tabs[0]);
  if (scope.tabId && !tab) {
    throw new Error('The linked tab was not found in this Google Docs document. Copy a new tab link.');
  }
  const returnedTabId = record(tab?.tabProperties)?.tabId;
  const tabId = scope.tabId ?? (typeof returnedTabId === 'string' && id.test(returnedTabId) ? returnedTabId : undefined);
  const body = record(tab ? record(tab.documentTab)?.body : document.body);
  const paragraphs = selectSection(readParagraphs(list(body?.content)), scope.headingId);
  const lines: CopyLine[] = [];
  let lastHeading = scope.headingId;
  for (const [paragraphIndex, paragraph] of paragraphs.entries()) {
    if (paragraph.headingId !== undefined) lastHeading = paragraph.headingId;
    else if (paragraph.depth !== undefined) lastHeading = undefined;
    for (const [lineIndex, line] of paragraph.text.split(/\r\n|[\r\n\u000b]/).entries()) {
      const copy = normalize(line);
      if (!copy) continue;
      lines.push({
        id: `docs-${paragraph.startIndex ?? 'p'}-${paragraphIndex + 1}-${lineIndex + 1}`,
        text: copy,
        source: googleLink({ documentId: scope.documentId, tabId, headingId: lastHeading }),
      });
    }
  }
  if (!lines.length) throw new Error('The selected Google Docs content has no reviewable paragraph or list text.');
  return { source: googleLink({ ...scope, tabId }), lines };
}
