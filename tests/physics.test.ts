import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics, readTopFace, simulateThrow, Tray } from '../src/physics/dice';

const tray: Tray = { cx: 0, cz: 28, halfX: 14, halfZ: 6, floorY: 0.5, wallHeight: 2, floor: 'felt' };

beforeAll(async () => {
  await initPhysics();
});

describe('dé physique', () => {
  it('lit la face du dessus', () => {
    expect(readTopFace({ x: 0, y: 0, z: 0, w: 1 }).value).toBe(1);
    // rotation de 180° autour de x → face 6 en haut
    expect(readTopFace({ x: 1, y: 0, z: 0, w: 0 }).value).toBe(6);
  });

  it('est déterministe', () => {
    const a = simulateThrow({ seed: 42, dirX: 0.2, dirZ: -1, power: 0.7 }, tray);
    const b = simulateThrow({ seed: 42, dirX: 0.2, dirZ: -1, power: 0.7 }, tray);
    expect(a.value).toBe(b.value);
    expect(a.frameCount).toBe(b.frameCount);
    expect(Array.from(a.frames)).toEqual(Array.from(b.frames));
  });

  it('s’arrête dans la piste, à plat, en un temps raisonnable', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const r = simulateThrow({ seed, dirX: (seed % 5) - 2, dirZ: -1, power: (seed % 10) / 9 }, tray);
      const last = (r.frameCount - 1) * 7;
      const x = r.frames[last],
        z = r.frames[last + 2],
        y = r.frames[last + 1];
      expect(Math.abs(x - tray.cx)).toBeLessThan(tray.halfX);
      expect(Math.abs(z - tray.cz)).toBeLessThan(tray.halfZ);
      expect(y).toBeLessThan(tray.floorY + 1.2);
      expect(r.frameCount / 60).toBeLessThan(7 * (r.rethrows + 1));
      expect(r.impacts.length).toBeGreaterThan(0);
    }
  });

  it('est équitable (chi² sur 1200 lancers)', () => {
    const counts = [0, 0, 0, 0, 0, 0];
    const N = 1200;
    for (let i = 0; i < N; i++) {
      const r = simulateThrow({ seed: 1000 + i * 7919, dirX: 0, dirZ: -1, power: 0.6 }, tray);
      counts[r.value - 1]++;
    }
    const e = N / 6;
    const chi2 = counts.reduce((a, c) => a + ((c - e) * (c - e)) / e, 0);
    // 5 degrés de liberté, seuil à 1 % : 15,09
    expect(chi2, `répartition ${counts}`).toBeLessThan(15.09);
  }, 120000);

  it('mode adresse : bouscule un pion placé sur la trajectoire', () => {
    // Plateau entier comme piste, plusieurs pions répartis.
    const board: Tray = { cx: 0, cz: 0, halfX: 20, halfZ: 20, floorY: 1.6, wallHeight: 1, floor: 'board' };
    const obstacles = [];
    for (let i = 0; i < 25; i++) {
      obstacles.push({ id: 'p' + i, x: -16 + (i % 5) * 8, y: board.floorY, z: -16 + Math.floor(i / 5) * 8, radius: 0.9, height: 2.2 });
    }
    let touched = 0;
    let pushed = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = simulateThrow({ seed, dirX: 0.3, dirZ: -1, power: 1 }, board, obstacles);
      touched += Object.keys(r.obstacleFrames).length;
      pushed += r.displaced.length;
    }
    expect(touched).toBeGreaterThan(0);
    expect(pushed).toBeGreaterThan(0);
  }, 60000);
});

describe('lancer en ligne divergent', () => {
  it('réoriente le dé sur la valeur du serveur sans changer la trajectoire', async () => {
    const { forceThrowValue } = await import('../src/physics/faces');
    const tray: Tray = { cx: 0, cz: 31, halfX: 15, halfZ: 7, floorY: 0.6, wallHeight: 2.4, floor: 'felt' };
    const res = simulateThrow({ seed: 7, dirX: 0.1, dirZ: -1, power: 0.8 }, tray);
    for (let v = 1; v <= 6; v++) {
      const forced = forceThrowValue(res, v);
      const k = (forced.frameCount - 1) * 7;
      const q = { x: forced.frames[k + 3], y: forced.frames[k + 4], z: forced.frames[k + 5], w: forced.frames[k + 6] };
      expect(readTopFace(q).value).toBe(v);
      expect(readTopFace(q).flatness).toBeGreaterThan(0.99);
      expect(forced.value).toBe(v);
      // Positions inchangées, quaternions toujours unitaires.
      for (let i = 0; i < forced.frameCount; i += 17) {
        for (let c = 0; c < 3; c++) expect(forced.frames[i * 7 + c]).toBe(res.frames[i * 7 + c]);
        const n = Math.hypot(forced.frames[i * 7 + 3], forced.frames[i * 7 + 4], forced.frames[i * 7 + 5], forced.frames[i * 7 + 6]);
        expect(n).toBeCloseTo(1, 5);
      }
    }
  });
});
