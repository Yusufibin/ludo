import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const mk = async () => {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'low' })));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  p.on('console', (m) => m.type() !== 'log' && !m.text().includes('GPU stall') && console.log('CONSOLE', m.type(), m.text()));
  await p.goto('http://localhost:8787/');
  await p.waitForSelector('body.ready', { state: 'attached', timeout: 30000 });
  await p.getByText('En ligne').click();
  return p;
};
const a = await mk();
await a.getByText('Créer un salon').click();
await a.waitForSelector('.code');
const code = (await a.locator('.code').textContent()).trim();
console.log('code', code);
const b = await mk();
await b.locator('.code-input').fill(code);
await b.getByRole('button', { name: 'Rejoindre' }).click();
await b.waitForSelector('.code');
await a.waitForTimeout(500);
console.log('A seats:', await a.locator('.seat').allTextContents());
await a.getByText('Lancer la partie').click();
await a.waitForSelector('.hud', { timeout: 10000 });
await b.waitForSelector('.hud', { timeout: 10000 });
for (let i = 0; i < 8; i++) {
  for (const p of [a, b]) {
    const r = p.locator('button.roll.ready');
    if (await r.count()) await r.click();
  }
  await a.waitForTimeout(2500);
}
console.log('A msg:', await a.locator('.msg').first().textContent());
console.log('B msg:', await b.locator('.msg').first().textContent());
await a.screenshot({ path: out + '/online-a.png' });
await b.screenshot({ path: out + '/online-b.png' });
await browser.close();
