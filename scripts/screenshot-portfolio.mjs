// Captures the homepage of each site in work/sites.json and writes
// work/shots/<id>.webp (1280x800) and work/shots/<id>-640.webp (640x400).
// Run by .github/workflows/portfolio-screenshots.yml (weekly + on change).
// A site that fails to load keeps its previous screenshot.
import { readFile, mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import sharp from 'sharp';

const sites = JSON.parse(await readFile(new URL('../work/sites.json', import.meta.url), 'utf8'));
const outDir = new URL('../work/shots/', import.meta.url);
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  locale: 'en-GB',
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 wirral.ai-portfolio',
});

let ok = 0;
for (const site of sites) {
  const page = await context.newPage();
  try {
    await page.goto(site.url, { waitUntil: 'networkidle', timeout: 45_000 }).catch(async () => {
      await page.goto(site.url, { waitUntil: 'load', timeout: 45_000 });
    });
    // Optional click to get past an entry screen (e.g. an age gate) — set "click" in sites.json.
    if (site.click) {
      await page.locator(site.click).first().click({ timeout: 8_000 });
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});
    }
    // Let entrance animations and lazy images settle, then hide common cookie banners.
    await page.waitForTimeout(2500);
    // Decline cookie banners that inline styles can't hide (e.g. Shopify's), then close any popup.
    await page.getByRole('button', { name: /^decline$/i }).first().click({ timeout: 2_000 }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('[aria-label*="close" i]:visible').first().click({ timeout: 1_500 }).catch(() => {});
    await page.waitForTimeout(3000);
    // Hide any popup still covering the middle of the page (spin-to-win, newsletter, etc.):
    // a fixed-position element (or one inside a fixed parent) at the viewport centre.
    await page.evaluate(() => {
      for (const [x, y] of [[0.5, 0.5], [0.5, 0.35], [0.5, 0.65]]) {
        let el = document.elementFromPoint(innerWidth * x, innerHeight * y);
        let top = null;
        for (let n = el; n && n !== document.body; n = n.parentElement) {
          if (getComputedStyle(n).position === 'fixed') top = n;
        }
        if (top && top.getBoundingClientRect().height > 120) top.style.setProperty('display', 'none', 'important');
      }
    }).catch(() => {});
    await page.addStyleTag({
      content: `[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[aria-label*="cookie" i]{display:none!important}`,
    }).catch(() => {});
    // Never publish a capture of a placeholder: unpublished builder pages, parked domains, etc.
    const text = (await page.evaluate(() => document.body?.innerText || '')).slice(0, 4000);
    if (/website unpublished|not yet been published|domain (is )?(for sale|parked)|this domain has been registered/i.test(text) || (text.length < 800 && /coming soon/i.test(text))) {
      throw new Error('site shows a placeholder page, not a live website');
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(500);
    const png = await page.screenshot({ type: 'png' });
    await sharp(png).resize(1280, 800, { fit: 'cover', position: 'top' }).webp({ quality: 78 }).toFile(new URL(`${site.id}.webp`, outDir).pathname);
    await sharp(png).resize(640, 400, { fit: 'cover', position: 'top' }).webp({ quality: 74 }).toFile(new URL(`${site.id}-640.webp`, outDir).pathname);
    console.log(`✓ ${site.name} (${site.url})`);
    ok++;
  } catch (err) {
    console.warn(`✗ ${site.name} (${site.url}): ${err.message} — keeping the previous screenshot`);
  } finally {
    await page.close();
  }
}
await browser.close();
if (ok === 0) {
  console.error('No screenshots captured.');
  process.exit(1);
}
