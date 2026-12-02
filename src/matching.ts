import { normalize, type Block, type CopyLine, type Finding } from './core.js';

export type CopyMatch = { copy: CopyLine; design?: Block; site?: Block };
export type CopyAlignment = { findings: Finding[]; matches: CopyMatch[]; uncertain: number };

type Candidate = { line: number; block: number; score: number };
type Assignment = { match?: Block; plausible: boolean };

const plausibleScore = 0.78;
const minimumMargin = 0.07;
const maxFuzzyLength = 320;

function addToIndex<T>(index: Map<string, T[]>, key: string, value: T): void {
  const entries = index.get(key);
  if (entries) entries.push(value);
  else index.set(key, [value]);
}

function score(left: string, right: string): number {
  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (a === b) return 1;
  const length = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < 5 || length > maxFuzzyLength) return 0;
  const allowed = Math.floor(length * (1 - plausibleScore));
  if (Math.abs(a.length - b.length) > allowed) return 0;

  // Banded edit distance makes long unrelated strings cheap to reject.
  let prior = new Array<number>(b.length + 1).fill(Infinity);
  let next = new Array<number>(b.length + 1).fill(Infinity);
  for (let j = 0; j <= Math.min(b.length, allowed); j++) prior[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const from = Math.max(1, i - allowed);
    const to = Math.min(b.length, i + allowed);
    next[from - 1] = from === 1 && i <= allowed ? i : Infinity;
    next[to + 1] = Infinity;
    let best = next[from - 1]!;
    for (let j = from; j <= to; j++) {
      next[j] = Math.min(prior[j]! + 1, next[j - 1]! + 1, prior[j - 1]! + Number(a[i - 1] !== b[j - 1]));
      best = Math.min(best, next[j]!);
    }
    if (best > allowed) return 0;
    [prior, next] = [next, prior];
  }
  return 1 - prior[b.length]! / length;
}

function assign(aliases: string[][], blocks: Block[]): Assignment[] {
  const results: Assignment[] = aliases.map(() => ({ plausible: false }));
  const exactLines = new Map<string, number[]>();
  const exactBlocks = new Map<string, number[]>();
  for (const [line, keys] of aliases.entries()) {
    for (const key of keys) if (key) addToIndex(exactLines, key, line);
  }
  const values = blocks.map(block => normalize(block.text));
  for (const [block, value] of values.entries()) if (value) addToIndex(exactBlocks, value, block);

  const taken = new Set<number>();
  for (const [line, keys] of aliases.entries()) {
    const candidates = new Set(keys.flatMap(key => exactBlocks.get(key) ?? []));
    if (!candidates.size) continue;
    const result = results[line]!;
    result.plausible = true;
    const [block] = candidates;
    if (candidates.size !== 1 || block === undefined || exactLines.get(values[block]!)?.length !== 1) continue;
    result.match = blocks[block];
    taken.add(block);
  }

  const byLine: Candidate[][] = aliases.map(() => []);
  const byBlock: Candidate[][] = blocks.map(() => []);
  for (const [line, keys] of aliases.entries()) {
    const result = results[line]!;
    if (result.plausible) continue;
    for (const [block, value] of values.entries()) {
      if (!value) continue;
      const similarity = Math.max(...keys.map(key => score(key, value)));
      if (similarity < plausibleScore) continue;
      result.plausible = true;
      if (taken.has(block)) continue;
      const candidate = { line, block, score: similarity };
      byLine[line]!.push(candidate);
      byBlock[block]!.push(candidate);
    }
  }

  for (const options of [...byLine, ...byBlock]) options.sort((a, b) => b.score - a.score);
  for (const [line, options] of byLine.entries()) {
    const [best, runnerUp] = options;
    if (!best) continue;
    const value = values[best.block]!;
    const threshold = value.length < 8 ? 1 : value.length < 18 ? 0.90 : 0.85;
    if (best.score < threshold || (runnerUp && best.score - runnerUp.score < minimumMargin)) continue;
    const [reverseBest, reverseRunnerUp] = byBlock[best.block]!;
    if (!reverseBest || reverseBest.line !== line || (reverseRunnerUp && best.score - reverseRunnerUp.score < minimumMargin)) continue;
    results[line]!.match = blocks[best.block];
  }
  return results;
}

function references(...sources: (string | undefined)[]): string {
  return [...new Set(sources.filter((source): source is string => Boolean(source)))].join(' → ');
}

function sitePageSource(source?: string): string | undefined {
  const location = source?.split(' · ')[0];
  if (!location) return undefined;
  try {
    const url = new URL(location);
    url.hash = '';
    return url.href;
  } catch {
    return location;
  }
}

function finding(kind: 'copy' | 'missing', stage: 'design' | 'site', copy: CopyLine, title: string,
  actual: string, sources: string, action: string): Finding {
  const expected = normalize(copy.text);
  const subject = expected.length > 40 ? expected.slice(0, 39).trimEnd() + '…' : expected;
  title += `: “${subject}”`;
  return {
    id: `${stage}-${kind}-${copy.id}`, kind, title, expected, actual, source: sources,
    draft: `${title}\nExpected: ${expected}\nObserved: ${actual}\n${action}\nEvidence: ${sources}`,
  };
}

/**
 * Aligns visible text independently at each stage. Repeated phrases, ties, and weak matches
 * remain unpaired, so callers can show coverage instead of treating every unpaired row as a bug.
 */
export function matchCopy(lines: CopyLine[], design: Block[], site: Block[]): CopyAlignment {
  const approved = lines.map(line => normalize(line.text));
  const figma = assign(approved.map(text => [text]), design);
  const browser = assign(approved.map((text, index) => [...new Set([text, normalize(figma[index]!.match?.text ?? '')].filter(Boolean))]), site);
  const browserHasVisibleText = site.some(block => Boolean(normalize(block.text)));
  const sitePage = sitePageSource(site.find(block => normalize(block.text))?.source);
  const findings: Finding[] = [];
  let uncertain = 0;
  const matches = lines.map((copy, index) => {
    const expected = approved[index]!;
    const figmaResult = figma[index]!;
    const browserResult = browser[index]!;
    const design = figmaResult.match;
    const site = browserResult.match;
    const designText = design && normalize(design.text);
    const siteText = site && normalize(site.text);
    if (!design || !site) uncertain++;
    if (design && designText !== expected) {
      const carriedThrough = site && designText === siteText;
      findings.push(finding('copy', 'design', copy,
        carriedThrough ? 'Figma and the website use different copy from the CopyDoc' : 'Figma copy differs',
        designText!, references(copy.source, design.source, carriedThrough ? site.source : undefined),
        carriedThrough ? 'Replace the text in Figma and on the website with the approved copy.'
          : 'Update this Figma layer to the approved copy, or resolve the difference with the copy owner.'));
    }
    if (site && siteText !== expected && siteText !== designText) {
      findings.push(finding('copy', 'site', copy, 'Website copy differs', siteText!,
        references(copy.source, design?.source, site.source), 'Update the website text to the approved copy.'));
    }
    if (!site && design && !browserResult.plausible && browserHasVisibleText) {
      findings.push(finding('missing', 'site', copy, 'Copy not found on the website',
        'No corresponding text found in the captured page', references(copy.source, design.source, sitePage),
        'Check that the copy is visible at this viewport, then add or restore the approved text.'));
    }
    return { copy, design, site };
  });
  return { findings, matches, uncertain };
}
