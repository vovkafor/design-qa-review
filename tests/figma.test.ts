import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PNG } from 'pngjs';
import { importFigmaFrame } from '../src/figma.js';

test('imports Figma layers and downloads the pinned PNG without the API token', async t => {
  const urls: string[] = [];
  const png = PNG.sync.write(new PNG({ width: 30, height: 20 }));
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    urls.push(url.href);
    assert.equal(init.redirect, 'error');
    if (url.hostname === 'cdn.example.test') {
      assert.equal(init.headers, undefined);
      return new Response(new Uint8Array(png));
    }
    assert.equal(url.hostname, 'api.figma.com');
    assert.equal(new Headers(init.headers).get('x-figma-token'), 'unit-test');
    if (url.pathname.includes('/nodes')) {
      return Response.json({ version: '42', nodes: { '1:1': { document: {
        id: '1:1', type: 'FRAME', absoluteBoundingBox: { x: 10, y: 40, width: 30, height: 20 },
        children: [{ id: '1:5', type: 'TEXT', name: 'qa:headline', characters: 'Launch notes',
          absoluteBoundingBox: { x: 13, y: 44, width: 22, height: 12 } }],
      } } } });
    }
    assert.equal(url.searchParams.get('version'), '42');
    assert.equal(url.searchParams.get('scale'), '1');
    return Response.json({ images: { '1:1': 'https://cdn.example.test/frame.png' } });
  });
  const result = await importFigmaFrame({ fileKey: 'Example', nodeId: '1-1', token: 'unit-test' });
  assert.deepEqual(result.viewport, { width: 30, height: 20 });
  assert.deepEqual(result.blocks, [{ id: 'headline', text: 'Launch notes',
    rect: { x: 3, y: 4, width: 22, height: 12 }, source: 'https://www.figma.com/design/Example?node-id=1-5' }]);
  assert.equal(urls.length, 3);
});
