import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
await ctx.addInitScript(() => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'low' })));
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
page.on('console', (m) => !m.text().includes('GPU stall') && console.log('C', m.text()));
await page.goto('http://localhost:4173/?debug&q=low');
await page.waitForSelector('body.ready', { state: 'attached' });
await page.evaluate(() => {
  const { game } = window.ludo;
  const bot = (c) => ({ color: c, name: c, kind: 'bot', bot: { personality: 'agressif', difficulty: 'normal' } });
  game.start({ players: [bot('red'), bot('green')], pawnsPerPlayer: 2, rules: { exitValues: [1, 6], threeSixesLoseTurn: true, mandatoryCapture: false, extraTurnOnCapture: true, extraTurnOnSix: true, exactFinish: false, skillMode: true, playToEnd: false } }, 'solo');
});
for (let i = 0; i < 10; i++) {
  await page.waitForTimeout(3000);
  console.log(await page.evaluate(() => { const g = window.ludo.game; return JSON.stringify({ msg: g.message, busy: g.busy, rolls: g.state.stats.red.rolls + g.state.stats.green.rolls, moves: g.state.moveCount, anim: window.ludo.stage.animator.active }); }));
}
await browser.close();
