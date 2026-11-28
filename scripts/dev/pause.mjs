import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'low' })));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:4173/?debug&q=low');
await page.waitForSelector('body.ready', { state: 'attached' });
await page.waitForTimeout(1500);
await page.screenshot({ path: out + '/home2.png' });
await page.getByText('Jouer contre des bots').click();
// Vous = bleu (défaut), on met le joueur humain en absent pour que seuls les bots jouent ? Non : on garde l'humain.
await page.getByText('Commencer').click();
await page.waitForTimeout(3000);
await page.screenshot({ path: out + '/game2.png' });
const progress = () => page.evaluate(() => { const s = window.ludo.game.state; return Object.values(s.stats).reduce((a, x) => a + x.rolls, 0) + s.moveCount; });
// Attendre un tour de bot en cours
const p0 = await progress();
await page.locator('button.menu').click();
await page.waitForTimeout(300);
const a = await progress();
await page.waitForTimeout(10000);
const b = await progress();
console.log('pendant la pause :', a, '→', b, b === a ? 'OK (figé)' : 'KO');
await page.getByText('Reprendre', { exact: true }).click();
await page.waitForTimeout(15000);
const c = await progress();
console.log('après reprise :', b, '→', c, c > b || (await page.evaluate(() => window.ludo.game.ui().canRoll)) ? 'OK (reprend)' : 'KO');
// Réglages en cours de partie
await page.locator('button.menu').click();
await page.getByText('Réglages').click();
const d = await progress();
await page.waitForTimeout(8000);
console.log('réglages ouverts :', d, '→', await progress(), 'paused=', await page.evaluate(() => window.ludo.game.isPaused));
await browser.close();
