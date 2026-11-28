import { initPhysics, simulateThrow } from '../../src/physics/dice';
import { BOARD_TRAY } from '../../src/core/layout';
await initPhysics();
for (let seed = 1; seed < 8; seed++) { const t=performance.now(); const r = simulateThrow({ seed, dirX: 0.2, dirZ: -1, power: 0.6 }, BOARD_TRAY); console.log(r.frameCount, r.rethrows, r.impacts.length, (performance.now()-t).toFixed(0)+'ms'); }
