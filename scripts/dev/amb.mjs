import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2];
const ambs = (process.argv[3] || 'salon,terrasse,cafe').split(',');
const q = process.argv[4] || 'high';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const amb of ambs) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addInitScript((a) => localStorage.setItem('ludo3d.settings', JSON.stringify({ ambiance: a, detectedTier: 'high' })), amb);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => m.type() === 'error' && console.log('ERR', m.text()));
  await page.goto('http://localhost:4173/?q=' + q);
  await page.waitForSelector('body.ready', { state: 'attached', timeout: 30000 });
  await page.getByText('Jouer contre des bots').click();
  await page.getByText('Commencer').click();
  await page.waitForTimeout(14000);
  await page.screenshot({ path: `${out}/amb-${amb}-${q}.png` });
  await ctx.close();
}
await browser.close();
