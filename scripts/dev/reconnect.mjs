import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const mk = async (ctx) => {
  ctx = ctx || (await browser.newContext({ ...devices['Pixel 7'] }));
  await ctx.addInitScript(() => { if (!localStorage.getItem('ludo3d.settings')) localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'low' })); });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await p.goto('http://localhost:8787/?debug');
  await p.waitForSelector('body.ready', { state: 'attached', timeout: 30000 });
  return p;
};
const a = await mk();
await a.getByText('En ligne').click();
await a.getByText('Créer un salon').click();
await a.waitForSelector('.code');
const code = (await a.locator('.code').textContent()).trim();
const ctxB = await browser.newContext({ ...devices['Pixel 7'] });
let b = await mk(ctxB);
await b.getByText('En ligne').click();
await b.locator('.code-input').fill(code);
await b.getByRole('button', { name: 'Rejoindre' }).click();
await b.waitForSelector('.code');
await a.getByText('Lancer la partie').click();
await b.waitForSelector('.hud');
await a.waitForTimeout(1500);

// 1. Coupure réseau de B.
await b.evaluate(() => window.ludo.game.net.ws.close());
await b.waitForTimeout(4000);
console.log('B après coupure :', await b.locator('.msg').first().textContent(), '| erreur:', await b.evaluate(() => window.ludo.game.ui().error));
const sA = await a.evaluate(() => window.ludo.game.state.moveCount + ':' + window.ludo.game.state.turn);
const sB = await b.evaluate(() => window.ludo.game.state.moveCount + ':' + window.ludo.game.state.turn);
console.log('états A/B :', sA, sB);

// 2. Rechargement de la page B.
await b.close();
b = await ctxB.newPage();
await b.goto('http://localhost:8787/?debug');
await b.waitForSelector('body.ready', { state: 'attached' });
await b.waitForTimeout(800);
const btn = b.getByText('Revenir à la partie en ligne');
console.log('bouton de retour visible :', await btn.count());
await btn.click();
await b.waitForSelector('.hud', { timeout: 10000 });
await b.waitForTimeout(1500);
console.log('B après rechargement :', await b.locator('.msg').first().textContent(), '| couleur:', await b.evaluate(() => window.ludo.game.online.you));
// 3. La partie continue pour les deux.
for (let i = 0; i < 6; i++) {
  for (const p of [a, b]) { const r = p.locator('button.roll.ready'); if (await r.count()) await r.click(); }
  await a.waitForTimeout(2000);
}
console.log('A/B en phase :', await a.evaluate(() => window.ludo.game.state.moveCount + window.ludo.game.state.stats.blue.rolls), await b.evaluate(() => window.ludo.game.state.moveCount + window.ludo.game.state.stats.blue.rolls));
// 4. Départ volontaire de B : plus de bouton de retour.
await b.locator('button.menu').click();
await b.getByText('Quitter la partie').click();
await b.waitForTimeout(500);
console.log('bouton de retour après départ volontaire :', await b.getByText('Revenir à la partie en ligne').count());
await browser.close();
