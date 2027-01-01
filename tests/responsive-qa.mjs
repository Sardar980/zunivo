import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.QA_URL || 'http://127.0.0.1:4173';

const VIEWPORTS = [
  { name: 'small_phone_320x568', width: 320, height: 568 },
  { name: 'compact_android_360x640', width: 360, height: 640 },
  { name: 'standard_phone_375x667', width: 375, height: 667 },
  { name: 'modern_phone_390x844', width: 390, height: 844 },
  { name: 'large_phone_430x932', width: 430, height: 932 },
  { name: 'foldable_tablet_600x960', width: 600, height: 960 },
  { name: 'tablet_768x1024', width: 768, height: 1024 },
  { name: 'tablet_820x1180', width: 820, height: 1180 },
  { name: 'large_tablet_1024x1366', width: 1024, height: 1366 },
  { name: 'tablet_landscape_1180x820', width: 1180, height: 820 },
  { name: 'desktop_1366x900', width: 1366, height: 900 },
];

const ROUTES = [
  '/',
  '/auth',
  '/chats',
  '/calls',
  '/clips',
  '/stories',
  '/communities',
  '/live',
  '/share-studio',
  '/ai',
  '/creator',
  '/settings',
  '/admin',
];

const outDir = path.resolve('public/screenshots');
fs.mkdirSync(outDir, { recursive: true });

async function run() {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  let failCount = 0;

  // 1. Test all 11 viewports on Home + Auth + Chats
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    for (const route of ['/', '/auth', '/chats']) {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(900); // allow splash screen to complete cleanly
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        return {
          scrollWidth: doc.scrollWidth,
          innerWidth: window.innerWidth,
          overflowX: doc.scrollWidth > window.innerWidth + 1,
          textLen: (document.body.innerText || '').trim().length,
        };
      });
      const status = !metrics.overflowX && metrics.textLen > 30 && errors.length === 0 ? 'PASS' : 'FAIL';
      if (status === 'FAIL') failCount += 1;
      results.push({ viewport: vp.name, route, ...metrics, errors: [...errors], status });

      if (route === '/' && ['modern_phone_390x844', 'tablet_820x1180', 'desktop_1366x900'].includes(vp.name)) {
        await page.screenshot({ path: path.join(outDir, `zunivo-home-${vp.name}.png`) });
      }
      if (route === '/auth' && vp.name === 'modern_phone_390x844') {
        await page.screenshot({ path: path.join(outDir, `zunivo-auth-${vp.name}.png`) });
      }
    }
    await context.close();
  }

  // 2. Test every remaining major screen at Phone (390x844) and Desktop (1366x900)
  for (const vp of [
    { name: 'modern_phone_390x844', width: 390, height: 844 },
    { name: 'desktop_1366x900', width: 1366, height: 900 },
  ]) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));

    for (const route of ROUTES.slice(3)) {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(850);
      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        return {
          scrollWidth: doc.scrollWidth,
          innerWidth: window.innerWidth,
          overflowX: doc.scrollWidth > window.innerWidth + 1,
          textLen: (document.body.innerText || '').trim().length,
        };
      });
      const status = !metrics.overflowX && metrics.textLen > 30 && errors.length === 0 ? 'PASS' : 'FAIL';
      if (status === 'FAIL') failCount += 1;
      results.push({ viewport: vp.name, route, ...metrics, errors: [...errors], status });
    }
    await context.close();
  }

  await browser.close();
  fs.writeFileSync(path.resolve('docs/responsive-qa-results.json'), JSON.stringify({ testedAt: new Date().toISOString(), totalChecks: results.length, failCount, results }, null, 2));
  console.log(JSON.stringify({ totalChecks: results.length, passCount: results.length - failCount, failCount }, null, 2));
  if (failCount > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
