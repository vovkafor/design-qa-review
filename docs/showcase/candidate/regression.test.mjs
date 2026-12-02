import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Set REVIEW_URL to the preview under test.
const target = process.env.REVIEW_URL;
assert.ok(target, 'Set REVIEW_URL to the page under test');
const cases = [
  {
    "expected": "Get early access",
    "stale": "Get early acess"
  },
  {
    "expected": "Made for weekends away."
  }
];
let browser;
let page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1040, height: 720 } });
  await page.goto(target, { waitUntil: 'load', timeout: 20000 });
});
after(async () => { await browser?.close(); });

for (const { expected, stale } of cases) {
  test('Approved copy: ' + expected, async () => {
    const approved = page.getByText(expected, { exact: true }).filter({ visible: true }).first();
    await approved.waitFor({ state: 'visible', timeout: 3000 });
    if (stale) {
      const outdated = page.getByText(stale, { exact: true }).filter({ visible: true });
      assert.equal(await outdated.count(), 0, 'Outdated copy still visible');
    }
  });
}
