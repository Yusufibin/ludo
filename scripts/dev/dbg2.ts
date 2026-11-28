import { initPhysics, simulateThrow } from '../../src/physics/dice';
await initPhysics();
const tray = { cx: 0, cz: 28, halfX: 14, halfZ: 6, floorY: 0.5, wallHeight: 2, floor: 'felt' as const };
const r = simulateThrow({ seed: 2, dirX: 0, dirZ: -1, power: 0.6 }, tray);
let out = '';
for (let k = 0; k < r.frameCount; k += 3) out += k + ' ' + Array.from(r.frames.slice(k*7, k*7+3)).map(v=>v.toFixed(1)).join(' ') + '\n';
console.log(out, r.impacts);
