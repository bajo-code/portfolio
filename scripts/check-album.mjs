// Checks albums end to end against the dev server, with the expectations read from
// public/albums/collection.json: the booklet has the album's page count and every interior panel is
// drawn whole from its scan (half a spread each, nothing cropped, proportions kept), and turning
// reaches every page, on desktop and on a phone. SHOTS=<dir> saves captures of the row and the
// booklet.
// PLAYWRIGHT_CORE=../leafthrough/node_modules/playwright-core/index.mjs node scripts/check-album.mjs [url] [album id ...]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.PLAYWRIGHT_CORE
  ? pathToFileURL(resolve(process.env.PLAYWRIGHT_CORE)).href : 'playwright-core');

const args = process.argv.slice(2);
const url = /^https?:/.test(args[0] ?? '') ? args.shift() : 'http://127.0.0.1:5173/';
const collection = JSON.parse(await readFile(new URL('../public/albums/collection.json', import.meta.url), 'utf8'));
const albums = args.length ? args.map((id) => collection.albums.find((album) => album.id === id) ?? assert.fail(`No album ${id}`)) : collection.albums;

const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
try {
  for (const album of albums) {
    const spreads = album.bookletScans?.length ?? 0;
    const panels = spreads * 2;
    const pages = album.bookletPageCount ?? (spreads + 1) * 2;
    console.log(`${album.id}: ${pages} pages from ${spreads} spreads`);
    for (const [name, width, height] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
      const errors = [], failedArtwork = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('response', (r) => { if (r.url().includes('/albums/') && r.status() !== 200) failedArtwork.push(r.url()); });
      await page.addInitScript((id) => {
        // Every draw of a booklet scan into a page canvas, to check the panel it takes.
        window.__panelDraws = [];
        const draw = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
          if (image instanceof HTMLImageElement && image.src.includes(`/albums/${id}/booklet/`) && args.length === 8 && args[2] > 100 && args[3] > 100) {
            window.__panelDraws.push({ source: image.src, imageWidth: image.naturalWidth, imageHeight: image.naturalHeight, rect: args });
          }
          return draw.call(this, image, ...args);
        };
      }, album.id);
      const shots = process.env.SHOTS;
      const shot = async (what) => { if (shots) await page.screenshot({ path: `${shots}/${album.id}-${what}-${width}x${height}.png` }); };

      await page.goto(`${url}#/${album.id}`);
      await page.waitForFunction(() => window.scene && !window.scene.viewBusy());
      await page.waitForTimeout(800);
      await shot('row');

      await page.goto(`${url}#/${album.id}/booklet`);
      await page.waitForFunction(() => window.scene?.bookletShown && !window.scene.viewBusy());
      await page.waitForFunction((n) => window.__panelDraws.length === n, panels);
      assert.equal(await page.evaluate(() => window.scene.magazine.pageCount), pages, 'The booklet has the album\'s page count');
      await shot('booklet-cover');
      const draws = await page.evaluate(() => window.__panelDraws);
      assert.equal(draws.length, panels, `${spreads} complete spreads supply ${panels} interior pages`);
      for (const [i, d] of draws.entries()) {
        const [sx, sy, sw, sh, , , dw, dh] = d.rect;
        assert.equal(sx, (i % 2) * d.imageWidth / 2, 'Each panel starts at its real outer/centre boundary');
        assert.equal(sy, 0);
        assert.equal(sw, d.imageWidth / 2, 'No horizontal artwork is cropped');
        assert.equal(sh, d.imageHeight, 'No vertical artwork is cropped');
        assert.ok(Math.abs(sw / sh - dw / dh) < 1e-8, 'Artwork proportions are preserved');
      }
      const seen = new Set();
      for (let n = 0; n < pages; n++) {
        (await page.evaluate(() => window.scene.magazine.visiblePages)).forEach((p) => seen.add(p));
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => !window.scene.magazine.turning);
        if (n === 2 || n === 5) await shot(`booklet-turn${n}`);
      }
      assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: pages }, (_, i) => i), 'Turning reaches every page');
      assert.deepEqual(errors, []);
      assert.deepEqual(failedArtwork, []);
      console.log(`  ${name}: ${draws.length} panels whole, ${pages} pages reached`);
      await page.close();
    }
  }
} finally { await browser.close(); }
