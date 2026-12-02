import { PNG } from 'pngjs';

export type Rect = { x: number; y: number; width: number; height: number };
export type Viewport = Pick<Rect, 'width' | 'height'>;
export type Block = { id: string; text: string; rect: Rect; source: string };
export type Snapshot = { source: string; viewport: Viewport; blocks: Block[]; image: Buffer };
export type Evidence = { expected: string; actual: string };
export type Kind = 'missing' | 'copy' | 'order' | 'geometry' | 'visual' | 'behavior';
export type Finding = {
  id: string; kind: Kind; title: string; expected: string; actual: string; source: string;
  draft?: string; evidence?: Evidence; review?: string;
};
export type Region = { scope: string; id: string; design: Rect; site: Rect; pixels: number };
export type CopyLine = { id: string; text: string; source: string };

const idPattern = /^[a-z][a-z0-9_-]{0,63}$/;
export function validId(id: string): boolean { return idPattern.test(id); }
export function normalize(text: string): string { return text.normalize('NFC').replace(/\s+/g, ' ').trim(); }

export function parseCopy(markdown: string, name: string): CopyLine[] {
  const lines = markdown.split(/\r?\n/);
  const result: CopyLine[] = [];
  const seen = new Set<string>();
  for (const [i, line] of lines.entries()) {
    if (!line.startsWith('- ')) continue;
    const split = /^- ([^:]+):\s*(.+?)\s*$/.exec(line);
    if (!split?.[1] || !split[2] || !validId(split[1]) || !normalize(split[2]) || seen.has(split[1])) {
      throw new Error(`Invalid or duplicate CopyDoc block at ${name}:${i + 1}`);
    }
    seen.add(split[1]);
    result.push({ id: split[1], text: normalize(split[2]), source: `${name}:${i + 1}` });
  }
  if (!result.length) throw new Error('CopyDoc needs at least one “- id: text” entry.');
  return result;
}

function add(findings: Finding[], kind: Kind, scope: string, id: string, title: string,
  expected: string, actual: string, source: string): Finding {
  const finding = { id: `${scope}-${kind}-${id}`, kind, title, expected, actual, source,
    draft: `${title}\nExpected: ${expected}\nObserved: ${actual}\nEvidence: ${source}` };
  findings.push(finding);
  return finding;
}

function compareCopy(copy: CopyLine[], design: Snapshot, site: Snapshot, findings: Finding[]): void {
  for (const entry of copy) {
    for (const [stage, snapshot] of [['design', design], ['site', site]] as const) {
      const block = snapshot.blocks.find(block => block.id === entry.id);
      const source = `${entry.source} → ${block?.source ?? snapshot.source}`;
      if (!block) add(findings, 'missing', stage, entry.id, `Missing ${entry.id} on ${stage}`, entry.text, 'Block absent', source);
      else if (normalize(block.text) !== entry.text) {
        add(findings, 'copy', stage, entry.id, `Copy mismatch on ${stage}: ${entry.id}`, entry.text, normalize(block.text) || '(empty)', source);
      }
    }
  }
  for (const [stage, snapshot] of [['design', design], ['site', site]] as const) {
    const observed = snapshot.blocks.map(block => block.id).filter(id => copy.some(entry => entry.id === id));
    const expected = copy.map(entry => entry.id).filter(id => observed.includes(id));
    if (expected.join(',') !== observed.join(',')) {
      add(findings, 'order', stage, 'sequence', `Block order differs on ${stage}`, expected.join(' → '),
        observed.join(' → '), `${copy[0]?.source} → ${snapshot.source}`);
    }
  }
}

function imageRect(rect: Rect, bounds: Viewport): Rect | undefined {
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const right = Math.min(bounds.width, Math.round(rect.x + rect.width));
  const bottom = Math.min(bounds.height, Math.round(rect.y + rect.height));
  if (right <= x || bottom <= y) return undefined;
  return { x, y, width: right - x, height: bottom - y };
}

function pixelsChanged(a: PNG, b: PNG, aRect: Rect, bRect: Rect): number {
  let changed = 0;
  for (let y = 0; y < aRect.height; y++) {
    for (let x = 0; x < aRect.width; x++) {
      const left = ((y + aRect.y) * a.width + aRect.x + x) * 4;
      const right = ((y + bRect.y) * b.width + bRect.x + x) * 4;
      if ([0, 1, 2].some(channel => {
        const aAlpha = a.data[left + 3]! / 255;
        const bAlpha = b.data[right + 3]! / 255;
        const before = a.data[left + channel]! * aAlpha + 255 * (1 - aAlpha);
        const after = b.data[right + channel]! * bAlpha + 255 * (1 - bAlpha);
        return Math.abs(before - after) > 28;
      })) changed++;
    }
  }
  return changed / (aRect.width * aRect.height);
}

function formatRect(rect: Rect) {
  return `x ${rect.x.toFixed(1)}, y ${rect.y.toFixed(1)}, width ${rect.width.toFixed(1)}, height ${rect.height.toFixed(1)} px`;
}

export function compare(copy: CopyLine[], design: Snapshot, site: Snapshot) {
  const a = PNG.sync.read(design.image);
  const b = PNG.sync.read(site.image);
  const { width, height } = design.viewport;
  if (a.width !== width || a.height !== height || b.width !== width || b.height !== height) {
    throw new Error('Design and browser PNGs must match the declared viewport at 1×.');
  }
  const findings: Finding[] = [];
  const regions: Region[] = [];
  compareCopy(copy, design, site, findings);
  for (const expected of design.blocks) {
    const actual = site.blocks.find(block => block.id === expected.id);
    if (!actual || normalize(actual.text) !== normalize(expected.text)) continue;
    const source = `${expected.source} → ${actual.source}`;
    const shift = (Object.keys(expected.rect) as (keyof Rect)[]).some(key => Math.abs(expected.rect[key] - actual.rect[key]) > 4);
    if (shift) {
      add(findings, 'geometry', 'site', expected.id, `Geometry differs: ${expected.id}`, formatRect(expected.rect), formatRect(actual.rect), source);
    }
    const aRect = imageRect(expected.rect, a);
    const bRect = imageRect(actual.rect, b);
    if (!aRect || !bRect || aRect.width !== bRect.width || aRect.height !== bRect.height) continue;
    const pixels = pixelsChanged(a, b, aRect, bRect);
    if (pixels < 0.12) continue;
    const finding = add(findings, 'visual', 'site', expected.id, `Appearance differs: ${expected.id}`,
      'Matches the reference region', `${(100 * pixels).toFixed(1)}% of pixels exceed the color threshold`, source);
    regions.push({ scope: finding.id, id: expected.id, design: aRect, site: bRect, pixels });
  }
  return { findings, regions };
}

export function crop(image: Buffer, rect: Rect): Buffer {
  const source = PNG.sync.read(image);
  const region = imageRect(rect, source);
  if (!region) throw new Error('Evidence region lies outside the screenshot.');
  const output = new PNG({ width: region.width, height: region.height });
  PNG.bitblt(source, output, region.x, region.y, region.width, region.height, 0, 0);
  return PNG.sync.write(output);
}
