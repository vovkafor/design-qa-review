import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { normalize, validId, type Block, type Snapshot, type Viewport } from './core.js';
import { importFigmaFrame } from './figma.js';
import type { FormScenario } from './browser.js';

function object(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`Expected object for ${name}.`);
  return value as Record<string, unknown>;
}
function string(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Expected nonempty string for ${name}.`);
  return value;
}
function number(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Expected finite number for ${name}.`);
  return value;
}
function viewport(value: unknown): Viewport {
  const input = object(value, 'viewport');
  const width = number(input.width, 'viewport width');
  const height = number(input.height, 'viewport height');
  if (![width, height].every(size => Number.isSafeInteger(size) && size >= 1 && size <= 4096)) {
    throw new Error('Viewport dimensions must be integers between 1 and 4096.');
  }
  return { width, height };
}
export async function json(path: string): Promise<unknown> { return JSON.parse(await readFile(path, 'utf8')); }
export function form(value: unknown): FormScenario {
  const input = object(value, 'form');
  if (!Array.isArray(input.cases) || !input.cases.length) throw new Error('A form scenario needs one or more cases.');
  const cases = input.cases.map((value, index) => {
    const item = object(value, `case ${index + 1}`);
    if (typeof item.value !== 'string') throw new Error('Form case value must be a string.');
    return { name: string(item.name, 'case name'), value: item.value, expected: string(item.expected, 'expected status') };
  });
  return { input: string(input.input, 'input selector'), submit: string(input.submit, 'submit selector'), status: string(input.status, 'status selector'), cases };
}
async function exportedDesign(file: string): Promise<Snapshot> {
  const input = object(await json(file), 'design export');
  const source = string(input.source, 'design source');
  const ids = new Set<string>();
  if (!Array.isArray(input.blocks) || !input.blocks.length) throw new Error('A design export needs one or more blocks.');
  const blocks: Block[] = input.blocks.map(value => {
    const item = object(value, 'design block');
    const id = string(item.id, 'design block id');
    if (!validId(id) || ids.has(id)) throw new Error('Invalid or duplicate design export id.');
    ids.add(id);
    const bounds = object(item.rect, 'design block bounds');
    const rect = { x: number(bounds.x, 'x'), y: number(bounds.y, 'y'),
      width: number(bounds.width, 'width'), height: number(bounds.height, 'height') };
    if (rect.width <= 0 || rect.height <= 0) throw new Error('Design block dimensions must be positive.');
    if (typeof item.text !== 'string') throw new Error('Design block text must be a string.');
    return { id, text: normalize(item.text), rect, source: string(item.source, 'block source') };
  });
  blocks.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  return { source, blocks, viewport: viewport(input.viewport), image: await readFile(resolve(dirname(file), string(input.image, 'image path'))) };
}
export async function config(path: string) {
  const input = object(await json(path), 'review config');
  const base = dirname(resolve(path));
  const copy = string(input.copy, 'CopyDoc path');
  const target = new URL(string(input.site, 'website URL'));
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
    throw new Error('Review website must be an HTTP(S) URL without embedded credentials.');
  }
  const reference = object(input.design, 'design');
  let design: Snapshot;
  if (reference.export) {
    if (reference.fileKey || reference.nodeId) throw new Error('Choose either an offline export or a Figma frame.');
    design = await exportedDesign(resolve(base, string(reference.export, 'design export path')));
  } else {
    const token = process.env.FIGMA_TOKEN;
    if (!token) throw new Error('Set FIGMA_TOKEN with file_content:read to import a Figma frame.');
    design = await importFigmaFrame({ token, fileKey: string(reference.fileKey, 'Figma file key'), nodeId: string(reference.nodeId, 'Figma frame id') });
    viewport(design.viewport);
  }
  return { copy, markdown: await readFile(resolve(base, copy), 'utf8'), target: target.href, design, scenario: form(input.form) };
}
