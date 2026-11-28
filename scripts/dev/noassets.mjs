import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
for (const block of [false, true]) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'medium' })));
  const page = await ctx.newPage();
  const errs = [];
  const reqs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !/GPU stall|PCF/.test(m.text()) && errs.push(m.type() + ' ' + m.text().slice(0, 120)));
  if (block) await page.route('**/assets/**', (r) => (r.request().url().includes('/assets/tex') || r.request().url().includes('/hdri') ? r.abort() : r.continue()));
  page.on('requestfinished', (r) => r.url().includes('/assets/') && !r.url().includes('/assets/index') && reqs.push(r.url().split('/assets/')[1]));
  const t0 = Date.now();
  await page.goto('http://localhost:4173/?debug&q=medium');
  await page.waitForSelector('body.ready', { state: 'attached' });
  const ready = Date.now() - t0;
  await page.waitForTimeout(12000);
  const scanned = await page.evaluate(() => !!window.ludo.stage.scans);
  console.log(block ? 'ASSETS BLOQUÉS' : 'NORMAL', '| premier écran', ready, 'ms | scans appliqués:', scanned, '| fichiers:', reqs.length);
  console.log('  messages:', errs.length ? errs : 'aucun');
  await ctx.close();
}
await browser.close();
