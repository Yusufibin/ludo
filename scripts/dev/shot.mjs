import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] || '/tmp';
const url = process.argv[3] || 'http://localhost:4173/';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message + '\n' + e.stack));
const t0 = Date.now();
await page.goto(url);
try { await page.waitForSelector('body.ready', { timeout: 20000, state: 'attached' }); } catch (e) { console.log(logs.join('\n')); await page.screenshot({ path: out + '/00-fail.png' }); process.exit(1); }
console.log('ready in', Date.now() - t0, 'ms');
await page.waitForTimeout(6000);
await page.screenshot({ path: out + '/01-home.png' });
await page.getByText('Jouer contre des bots').click();
await page.waitForTimeout(500);
await page.screenshot({ path: out + '/02-setup.png' });
await page.getByText('Commencer').click();
await page.waitForTimeout(2500);
await page.screenshot({ path: out + '/03-game.png' });
for (let i = 0; i < 6; i++) {
  const btn = page.locator('button.roll.ready');
  if (await btn.count()) { await btn.click(); console.log('roll'); }
  await page.waitForTimeout(2500);
  await page.screenshot({ path: out + `/04-turn-${i}.png` });
}
console.log(logs.join('\n'));
await browser.close();
