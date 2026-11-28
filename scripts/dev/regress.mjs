import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'low', flatMode: true })));
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto('http://localhost:4173/?debug&q=low');
await page.waitForSelector('body.ready', { state: 'attached' });
// Solo avec le réglage « à plat » activé : la vue doit rester en 3/4.
await page.getByText('Jouer contre des bots').click();
await page.getByText('Commencer').click();
await page.waitForTimeout(1500);
console.log('solo, flatMode scène :', await page.evaluate(() => window.ludo.stage.options.flatMode), '| HUD à plat :', await page.locator('.hud.flat').count());
// Capture préparée + coup humain au tap sur l'écran (sélection élargie).
await page.evaluate(() => {
  const { game, stage } = window.ludo;
  const s = game.state;
  const me = s.config.players.find((p) => p.kind === 'human').color;
  game.stop();
  game.settings = { ...game.settings, autoPlaySingle: false };
  s.turn = s.config.players.findIndex((p) => p.color === me);
  s.phase = 'roll';
  game.state = s;
  stage.syncPawns(s);
  void stage.faceColor(me, false);
});
await page.waitForTimeout(500);
await page.evaluate(() => window.ludo.game.applyAction({ type: 'roll', value: 6 }));
await page.waitForTimeout(2500);
const u = await page.evaluate(() => window.ludo.game.ui());
console.log('attente du coup humain :', u.awaitingMove);
// Tap sur le fantôme d'arrivée / le pion en surbrillance via le centre du halo projeté.
const pt = await page.evaluate(() => {
  const { stage } = window.ludo;
  const h = stage.highlighted[0];
  const p = h.ghost.clone().applyMatrix4(stage.boardRoot.matrixWorld).project(stage.camera);
  const r = stage.canvas.getBoundingClientRect();
  return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height - 8 };
});
await page.mouse.click(pt.x, pt.y);
await page.waitForTimeout(4000);
console.log('coup joué au tap :', await page.evaluate(() => window.ludo.game.state.moveCount));
await page.screenshot({ path: out + '/regress.png' });
console.log('erreurs :', errs.length ? errs : 'aucune');
await browser.close();
