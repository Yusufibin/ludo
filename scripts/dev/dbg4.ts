import { initPhysics, simulateThrow } from '../../src/physics/dice';
await initPhysics();
const tray = { cx: 0, cz: 28, halfX: 14, halfZ: 6, floorY: 0.5, wallHeight: 2, floor: 'felt' as const };
for (let seed=1; seed<2; seed++){
const r = simulateThrow({ seed, dirX: 0, dirZ: -1, power: 1 }, tray, [{ id: 'a', x: 0, y: 0.5, z: 29, radius: 0.9, height: 2.2 }]);
let out = '';
for (let k = 0; k < r.frameCount; k += 2) out += k + ' ' + Array.from(r.frames.slice(k*7, k*7+3)).map(v=>v.toFixed(1)).join(' ') + ' | ';
console.log(seed, out, Object.keys(r.obstacleFrames), r.displaced, r.obstacleFrames.a?.slice(-7));
}
