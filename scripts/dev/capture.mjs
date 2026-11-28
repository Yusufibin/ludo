import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'medium', colorblind: true })));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto('http://localhost:4173/?debug&q=medium');
await page.waitForSelector('body.ready', { state: 'attached' });
await page.evaluate(() => {
  const { game, stage } = window.ludo;
  game.start({ players: [{ color: 'red', name: 'R', kind: 'human' }, { color: 'blue', name: 'B', kind: 'human' }], pawnsPerPlayer: 4, rules: { exitValues: [6], threeSixesLoseTurn: true, mandatoryCapture: false, extraTurnOnCapture: true, extraTurnOnSix: true, exactFinish: true, skillMode: false, playToEnd: false } }, 'solo');
  const s = game.state;
  s.pawns.red = [3, 20, 56, -1];
  s.pawns.blue = [18, 30, 49, -1]; // bleu 18 → idx 5
  // Roll forcé à 2 : rouge pion 0 capture bleu.
  game.state = s;
  stage.syncPawns(s);
  game.applyAction({ type: 'roll', value: 2 });
});
await page.waitForTimeout(3000);
await page.screenshot({ path: out + '/cap-highlight.png' });
page.evaluate(() => { window.ludo.game.humanMove(0); });
for (let i = 1; i <= 3; i++) { await page.waitForTimeout(i === 1 ? 4500 : 3000); await page.screenshot({ path: out + `/cap-${i}.png` }); }
await page.waitForTimeout(4000);
console.log("blue0", await page.evaluate(() => window.ludo.game.state.pawns.blue[0]));
const r = process.env.REPLAY ? await page.evaluate(async () => { const g = window.ludo.game; const b = await g.replayBest(true); return { best: !!g.best, video: b ? b.size + ' ' + b.type : null, blue0: g.state.pawns.blue[0], msg: g.message }; }) : null;
console.log(JSON.stringify(r));
await browser.close();
