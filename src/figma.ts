import type { Rect, Snapshot } from './core.js';

const api = 'https://api.figma.com/v1';
const maxBytes = 32 * 1024 * 1024;
const nodeIdPattern = /^\d+:\d+$/;
const blockNamePattern = /^qa:([a-z][a-z0-9_-]{0,63})$/;
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function bounds(node: Record<string, unknown>): Rect {
  const box = record(node.absoluteBoundingBox);
  const { x, y, width, height } = box ?? {};
  if (
    typeof x !== 'number' || !Number.isFinite(x) ||
    typeof y !== 'number' || !Number.isFinite(y) ||
    typeof width !== 'number' || !Number.isFinite(width) || width <= 0 ||
    typeof height !== 'number' || !Number.isFinite(height) || height <= 0
  ) {
    throw new Error('The Figma frame and all visible QA layers must have finite, positive bounds.');
  }
  return { x, y, width, height };
}

function link(fileKey: string, nodeId: string): string {
  return `https://www.figma.com/design/${fileKey}?node-id=${nodeId.replace(':', '-')}`;
}

function metadata(
  frame: Record<string, unknown>,
  frameBox: Rect,
  fileKey: string,
): Snapshot['blocks'] {
  const blocks: Snapshot['blocks'] = [];
  const found = new Set<string>();

  function visit(value: unknown, parentText?: string[]): void {
    const node = record(value);
    if (!node || node.visible === false) return;
    const name = typeof node.name === 'string' ? node.name.trim() : '';
    const match = name.match(blockNamePattern);
    const id = match?.[1];
    if ((!id && name.startsWith('qa:')) || (id && parentText)) {
      throw new Error('Use qa:<id> layer names with lowercase letters, digits, hyphens or underscores. QA layers cannot be nested.');
    }
    const ownText = id ? [] : parentText;
    if (ownText && node.type === 'TEXT' && typeof node.characters === 'string') {
      ownText.push(node.characters);
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child, ownText);
    }
    if (!id || !ownText) return;
    if (found.has(id)) throw new Error(`Duplicate Figma QA layer: qa:${id}`);
    if (typeof node.id !== 'string' || !nodeIdPattern.test(node.id)) {
      throw new Error(`Figma QA layer qa:${id} needs a directly addressable node ID.`);
    }
    found.add(id);
    const box = bounds(node);
    blocks.push({
      id,
      text: ownText.join(' ').trim(),
      rect: { ...box, x: box.x - frameBox.x, y: box.y - frameBox.y },
      source: link(fileKey, node.id),
    });
  }

  if (Array.isArray(frame.children)) {
    for (const child of frame.children) visit(child);
  }
  if (!blocks.length) throw new Error('The selected Figma frame has no visible qa:<id> layers.');
  return blocks.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

function visibleText(frame: Record<string, unknown>, frameBox: Rect, fileKey: string, frameId: string): Snapshot['blocks'] {
  const blocks: Snapshot['blocks'] = [];
  function visit(value: unknown): void {
    const node = record(value);
    if (!node || node.visible === false || node.opacity === 0) return;
    if (node.type === 'TEXT' && typeof node.characters === 'string' && node.characters.trim() && record(node.absoluteBoundingBox)) {
      const box = bounds(node);
      const id = typeof node.id === 'string' && nodeIdPattern.test(node.id) ? node.id : frameId;
      const rect = { ...box, x: box.x - frameBox.x, y: box.y - frameBox.y };
      if (rect.x < frameBox.width && rect.y < frameBox.height && rect.x + rect.width > 0 && rect.y + rect.height > 0) {
        blocks.push({ id: `layer-${blocks.length + 1}`, text: node.characters, rect, source: link(fileKey, id) });
      }
    }
    if (Array.isArray(node.children)) for (const child of node.children) visit(child);
  }
  visit(frame);
  if (!blocks.length) throw new Error('The selected Figma frame has no visible editable text. Outlined text is not available to copy review.');
  if (blocks.length > 1200) throw new Error('This Figma frame contains too many text layers. Select a smaller frame.');
  return blocks.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

export function parseFigmaLink(value: string): { fileKey: string; nodeId: string } {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error('Paste a Figma link to a selected frame.'); }
  const fileKey = /^\/(?:design|file)\/([a-zA-Z0-9]+)(?:\/|$)/.exec(url.pathname)?.[1];
  const nodeId = url.searchParams.get('node-id')?.replace('-', ':');
  if (url.protocol !== 'https:' || !['figma.com', 'www.figma.com'].includes(url.hostname) ||
    url.port || url.username || url.password || !fileKey || !nodeId || !nodeIdPattern.test(nodeId)) {
    throw new Error('Paste a figma.com design link with a selected frame (node-id in the URL).');
  }
  return { fileKey, nodeId };
}

async function request(url: URL, label: string, headers?: HeadersInit): Promise<Buffer> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...(headers ? { headers } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(45_000),
    });
  } catch {
    throw new Error(`Could not reach ${label}. Check your connection and try again.`);
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    const hint = response.status === 401 || response.status === 403
      ? ' Check the token, file access, and file_content:read scope.'
      : response.status === 429 ? ' Figma rate limit reached. Try again later.' : '';
    throw new Error(`${label} returned HTTP ${response.status}.${hint}`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined);
        throw new Error(`${label} exceeded the 32 MiB response limit.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function json(url: URL, label: string, token: string): Promise<Record<string, unknown>> {
  const body = await request(url, label, { 'X-Figma-Token': token });
  let payload: unknown;
  try {
    payload = JSON.parse(body.toString('utf8')) as unknown;
  } catch {
    throw new Error(`${label} returned invalid JSON.`);
  }
  const document = record(payload);
  if (!document) throw new Error(`${label} returned an invalid response.`);
  return document;
}

/** Uses a Figma personal access token with file_content:read. */
export async function importFigmaFrame({
  fileKey, nodeId, token, mode = 'marked',
}: {
  fileKey: string;
  nodeId: string;
  token: string;
  mode?: 'marked' | 'text';
}): Promise<Snapshot> {
  const normalizedId = nodeId.replace('-', ':');
  if (!/^[a-zA-Z0-9]+$/.test(fileKey) || !nodeIdPattern.test(normalizedId)) {
    throw new Error('Provide a Figma file key and a frame ID, such as 12:34 or 12-34.');
  }
  if (!token || /[^!-~]/.test(token)) {
    throw new Error('Provide a Figma personal access token in FIGMA_TOKEN.');
  }

  const nodesUrl = new URL(`${api}/files/${fileKey}/nodes`);
  nodesUrl.searchParams.set('ids', normalizedId);
  const nodes = await json(nodesUrl, 'Figma frame metadata', token);
  const entry = record(record(nodes.nodes)?.[normalizedId]);
  const frame = record(entry?.document);
  if (!frame || frame.id !== normalizedId || frame.type !== 'FRAME' || frame.visible === false) {
    throw new Error('The selected node could not be found or is not a visible Figma frame.');
  }
  const frameBox = bounds(frame);
  if (frameBox.width > 2560 || frameBox.height > 12000 || frameBox.width * frameBox.height > 18_000_000) {
    throw new Error('This frame exceeds the review size limit. Select a smaller Figma frame.');
  }
  const blocks = mode === 'text' ? visibleText(frame, frameBox, fileKey, normalizedId) : metadata(frame, frameBox, fileKey);

  const renderUrl = new URL(`${api}/images/${fileKey}`);
  renderUrl.search = new URLSearchParams({
    ids: normalizedId, scale: '1', format: 'png', use_absolute_bounds: 'true',
  }).toString();
  if (typeof nodes.version === 'string' && nodes.version) {
    renderUrl.searchParams.set('version', nodes.version);
  }
  const renders = await json(renderUrl, 'Figma frame render', token);
  const imageLocation = record(renders.images)?.[normalizedId];
  let imageUrl: URL | undefined;
  if (typeof imageLocation === 'string') {
    try {
      imageUrl = new URL(imageLocation);
    } catch {
      throw new Error('Figma returned an invalid image URL.');
    }
  }
  if (!imageUrl || imageUrl.protocol !== 'https:' || imageUrl.username || imageUrl.password) {
    throw new Error('Figma did not return a secure PNG URL for the selected frame.');
  }

  // The render URL is signed. Fetch it without passing any Figma API headers.
  const image = await request(imageUrl, 'the Figma render download');
  if (image.length < 33 || !image.subarray(0, 8).equals(pngSignature) ||
      image.readUInt32BE(8) !== 13 || image.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('Figma returned an invalid PNG.');
  }
  const viewport = { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
  if (!viewport.width || !viewport.height || Math.abs(viewport.width - frameBox.width) > 1 ||
      Math.abs(viewport.height - frameBox.height) > 1) {
    throw new Error('The Figma PNG does not match the selected frame bounds at scale 1.');
  }
  return { source: link(fileKey, normalizedId), image, viewport, blocks };
}
