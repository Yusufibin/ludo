import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'low', flatMode: true, ambiance: 'cafe' })));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:4173/?debug&q=low');
await page.waitForSelector('body.ready', { state: 'attached' });
await page.evaluate(() => {
  const h = (c) => ({ color: c, name: c, kind: 'human' });
  window.ludo.game.start({ players: [h('red'), h('green'), h('yellow'), h('blue')], pawnsPerPlayer: 4, rules: { exitValues: [1, 6], threeSixesLoseTurn: true, mandatoryCapture: false, extraTurnOnCapture: true, extraTurnOnSix: true, exactFinish: true, skillMode: false, playToEnd: false } }, 'local');
});
await page.waitForTimeout(5000);
await page.screenshot({ path: process.argv[2] + '/flat.png' });
await browser.close();
