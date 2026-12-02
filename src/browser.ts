import { chromium, type Browser, type Page, type BrowserContext } from 'playwright';
import { normalize, validId, type Block, type Snapshot, type Viewport } from './core.js';

export type FormScenario = {
  input: string; submit: string; status: string;
  cases: { name: string; value: string; expected: string }[];
};
export type Behavior = { passed: boolean; steps: { name: string; passed: boolean; detail: string }[] };

export async function openBrowser(): Promise<Browser> {
  return chromium.launch({ headless: true });
}

async function withPage<T>(browser: Browser, viewport: Viewport, run: (page: Page, context: BrowserContext) => Promise<T>): Promise<T> {
  const context = await browser.newContext({
    viewport, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: 'light',
    serviceWorkers: 'block', locale: 'en-US',
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(4_000);
    page.setDefaultNavigationTimeout(20_000);
    return await run(page, context);
  } finally { await context.close(); }
}

async function navigate(page: Page, target: string): Promise<void> {
  const response = await page.goto(target, { waitUntil: 'load' });
  if (response && !response.ok()) throw new Error(`Website returned HTTP ${response.status()}.`);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

export async function capture(browser: Browser, target: string, viewport: Viewport, source = target): Promise<Snapshot> {
  return withPage(browser, viewport, async page => {
    await navigate(page, target);
    const entries = await page.locator('[data-qa]:visible').evaluateAll(elements => elements.map(element => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { id: element.getAttribute('data-qa') ?? '', text: (element as HTMLElement).innerText ?? element.textContent ?? '',
        rect: { x, y, width, height } };
    }));
    const ids = new Set<string>();
    const blocks: Block[] = entries.map(entry => {
      if (!validId(entry.id) || ids.has(entry.id)) throw new Error('Invalid or duplicate visible data-qa id on the site.');
      ids.add(entry.id);
      return { ...entry, source: `${source} · [data-qa="${entry.id}"]` };
    });
    blocks.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    return { source, viewport, blocks, image: await page.screenshot({ animations: 'disabled', caret: 'hide' }) };
  });
}

export async function capturePageText(browser: Browser, target: string, viewport: Viewport, source?: string): Promise<Snapshot> {
  return withPage(browser, viewport, async page => {
    await navigate(page, target);
    const measure = await page.evaluate(() => {
      const scrolling = document.scrollingElement ?? document.documentElement;
      const width = Math.max(innerWidth, scrolling.scrollWidth);
      const height = Math.max(innerHeight, scrolling.scrollHeight);
      const groups = new Map<Element, { text: string; rect: { x: number; y: number; width: number; height: number }; tag: string }>();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const prose = 'h1,h2,h3,h4,h5,h6,p,li,td,th,dt,dd,figcaption,blockquote';
      let node: Node | null;
      while ((node = walker.nextNode())) {
        const text = node.textContent ?? '';
        const parent = node.parentElement;
        if (!text.trim() || !parent || parent.closest('script,style,template,noscript,textarea,select') ||
            !parent.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (!box.width || !box.height || box.right < 0 || box.bottom < 0 || box.left >= width) continue;
        const key = parent.closest(prose) ?? parent.closest('a,button,label,summary') ?? parent;
        const existing = groups.get(key);
        const x = Math.min(existing?.rect.x ?? box.x, box.x);
        const y = Math.min(existing?.rect.y ?? box.y, box.y);
        const right = Math.max(existing ? existing.rect.x + existing.rect.width : box.right, box.right);
        const bottom = Math.max(existing ? existing.rect.y + existing.rect.height : box.bottom, box.bottom);
        groups.set(key, {
          text: existing ? existing.text + text : text,
          tag: key.tagName.toLowerCase(),
          rect: { x, y, width: right - x, height: bottom - y },
        });
        if (groups.size > 2000) break;
      }
      return { width, height, blocks: [...groups.values()] };
    });
    if (measure.width > 2560 || measure.height > 12000 || measure.width * measure.height > 18_000_000) {
      throw new Error('The page is larger than the full-page capture limit. Try a shorter preview URL.');
    }
    if (!measure.blocks.length || measure.blocks.length > 2000) throw new Error('Could not capture a reasonable set of visible page text.');
    const location = source ?? page.url();
    const blocks = measure.blocks.map((block, index) => ({
      id: `page-copy-${index + 1}`, text: normalize(block.text), rect: block.rect,
      source: `${location} · ${block.tag} · “${normalize(block.text).slice(0, 85)}”`,
    })).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
    return { source: location, viewport, blocks, image: await page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' }) };
  });
}

export async function checkForm(browser: Browser, target: string, viewport: Viewport, scenario: FormScenario): Promise<Behavior> {
  const steps: Behavior['steps'] = [];
  for (const test of scenario.cases) {
    const step = await withPage(browser, viewport, async page => {
      try {
        await navigate(page, target);
        await page.locator(scenario.input).fill(test.value);
        await page.locator(scenario.submit).click();
        const status = page.locator(scenario.status);
        const expected = normalize(test.expected);
        const escaped = expected.split(' ').map(part => part.replace(/[.*+?^$${}()|[\]\\]/g, '\\$&')).join('\\s+');
        try {
          await status.filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`, 'u') }).waitFor({ timeout: 1500 });
        } catch (error) {
          if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
        }
        const observed = await status.innerText({ timeout: 1000 });
        const passed = normalize(observed) === normalize(test.expected);
        return { name: test.name, passed, detail: `Expected: ${test.expected} · Observed: ${observed || '(empty)'}` };
      } catch {
        return { name: test.name, passed: false, detail: 'Could not complete the scenario. Check the URL and selectors.' };
      }
    });
    steps.push(step);
  }
  return { passed: steps.every(step => step.passed), steps };
}
