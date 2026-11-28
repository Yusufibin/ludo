import { initPhysics, simulateThrow } from '../../src/physics/dice';
await initPhysics();
const tray = { cx: 0, cz: 28, halfX: 14, halfZ: 6, floorY: 0.5, wallHeight: 2, floor: 'felt' as const };
for (let seed = 1; seed <= 6; seed++) {
  const r = simulateThrow({ seed, dirX: (seed % 5) - 2, dirZ: -1, power: (seed % 10) / 9 }, tray);
  const f = r.frames; const l = (r.frameCount - 1) * 7;
  console.log(seed, r.value, r.frameCount, r.rethrows, [f[0], f[1], f[2]].map(v=>v.toFixed(1)), [f[l], f[l+1], f[l+2]].map(v=>v.toFixed(2)), r.impacts.length);
}
const r = simulateThrow({ seed: 3, dirX: 0, dirZ: -1, power: 1 }, tray, [{ id: 'a', x: 0, y: 0.5, z: 27, radius: 0.9, height: 2.2 }]);
console.log(Object.keys(r.obstacleFrames), r.displaced);
for (let k = 0; k < Math.min(r.frameCount, 120); k += 6) console.log(k, Array.from(r.frames.slice(k*7, k*7+3)).map(v=>v.toFixed(1)).join(' '));
