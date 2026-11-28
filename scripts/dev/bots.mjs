import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.argv[2];
const mode = process.argv[3] || 'skill';
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ ...devices['Pixel 7'] });
await ctx.addInitScript((m) => localStorage.setItem('ludo3d.settings', JSON.stringify({ detectedTier: 'medium', flatMode: m === 'flat', colorblind: m === 'flat' })), mode);
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message + e.stack));
page.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && !m.text().includes('GPU stall') && errs.push(m.text()));
await page.goto('http://localhost:4173/?debug&q=medium');
await page.waitForSelector('body.ready', { state: 'attached', timeout: 30000 });
await page.evaluate((m) => {
  const { game } = window.ludo;
  const bot = (c, p) => ({ color: c, name: p, kind: 'bot', bot: { personality: p, difficulty: 'normal' } });
  const human = (c) => ({ color: c, name: c, kind: 'human' });
  const rules = { exitValues: [1, 6], threeSixesLoseTurn: true, mandatoryCapture: false, extraTurnOnCapture: true, extraTurnOnSix: true, exactFinish: false, skillMode: m === 'skill', playToEnd: false };
  const players = m === 'flat' ? [human('red'), human('green'), human('yellow'), human('blue')] : [bot('red', 'agressif'), bot('green', 'agressif'), bot('yellow', 'rancunier'), bot('blue', 'opportuniste')];
  game.start({ players, pawnsPerPlayer: 2, rules }, m === 'flat' ? 'local' : 'solo');
}, mode);
const t0 = Date.now();
let shots = 0, captures = 0;
while (Date.now() - t0 < 150000) {
  const st = await page.evaluate(() => { const g = window.ludo.game; return { phase: g.state?.phase, cin: g.cinematicPlaying, best: !!g.best }; });
  if (mode === 'flat') {
    const u = await page.evaluate(() => window.ludo.game.ui());
    if (u.canRoll) await page.evaluate(() => window.ludo.game.quickRoll());
    else if (u.awaitingMove) await page.evaluate(() => window.ludo.game.humanMove(window.ludo.game.state.legalMoves[0].pawn));
  }
  if (st.cin && captures < 2) { captures++; await page.waitForTimeout(450); await page.screenshot({ path: `${out}/${mode}-capture-${captures}.png` }); }
  if (shots < 3 && (Date.now() - t0) > shots * 20000 + 8000) { await page.screenshot({ path: `${out}/${mode}-${shots++}.png` }); }
  if (st.phase === 'over') break;
  await page.waitForTimeout(250);
}
const st = await page.evaluate(() => ({ phase: window.ludo.game.state.phase, best: !!window.ludo.game.best, moves: window.ludo.game.state.moveCount }));
console.log(mode, JSON.stringify(st), 'captures seen', captures, 'elapsed', Date.now() - t0);
if (st.phase === 'over') {
  await page.screenshot({ path: `${out}/${mode}-end.png` });
  if (st.best) {
    const size = await page.evaluate(async () => { const b = await window.ludo.game.replayBest(true); return b ? b.size + ' ' + b.type : 'null'; });
    console.log('replay video', size);
  }
}
console.log(errs.slice(0, 10).join('\n'));
await browser.close();
