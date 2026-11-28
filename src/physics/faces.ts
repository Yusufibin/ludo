/**
 * Faces du dé et orientation, sans dépendance au moteur physique : utilisable par le contrôleur de
 * partie sans charger Rapier (chargé à la demande).
 */
import type { ThrowResult } from './dice';

/** Normales locales des faces et leur valeur. Faces opposées : total 7. */
export const FACES: { n: [number, number, number]; value: number }[] = [
  { n: [0, 1, 0], value: 1 },
  { n: [0, -1, 0], value: 6 },
  { n: [1, 0, 0], value: 2 },
  { n: [-1, 0, 0], value: 5 },
  { n: [0, 0, 1], value: 3 },
  { n: [0, 0, -1], value: 4 },
];

export function rotate(q: { x: number; y: number; z: number; w: number }, v: [number, number, number]): [number, number, number] {
  const [vx, vy, vz] = v;
  const { x, y, z, w } = q;
  const ix = w * vx + y * vz - z * vy;
  const iy = w * vy + z * vx - x * vz;
  const iz = w * vz + x * vy - y * vx;
  const iw = -x * vx - y * vy - z * vz;
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

/** Face du dessus et « netteté » (1 = parfaitement à plat). */
export function readTopFace(q: { x: number; y: number; z: number; w: number }): { value: number; flatness: number } {
  let best = -2;
  let value = 1;
  for (const f of FACES) {
    const up = rotate(q, f.n)[1];
    if (up > best) {
      best = up;
      value = f.value;
    }
  }
  return { value, flatness: best };
}

type Quat = { x: number; y: number; z: number; w: number };

/** Rotation la plus courte de `a` vers `b` (vecteurs unitaires) ; demi-tour autour d'un axe perpendiculaire s'ils sont opposés. */
function quatFromUnitVectors(a: [number, number, number], b: [number, number, number]): Quat {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) {
    // Axe perpendiculaire à a, choisi parmi les axes du cube : le demi-tour reste une symétrie du dé.
    const axis: [number, number, number] = Math.abs(a[0]) < 0.5 ? [1, 0, 0] : [0, 1, 0];
    return { x: axis[0], y: axis[1], z: axis[2], w: 0 };
  }
  const c: [number, number, number] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const w = 1 + d;
  const len = Math.hypot(c[0], c[1], c[2], w);
  return { x: c[0] / len, y: c[1] / len, z: c[2] / len, w: w / len };
}

/**
 * En ligne, le serveur fait foi. Si la physique de l'appareil diverge (autre processeur, autre
 * arrondi), on réoriente tout le lancer d'une rotation constante dans le repère du dé, choisie parmi
 * les symétries du cube : trajectoire, rebonds et sons restent les mêmes, mais le dé finit sur `value`.
 */
export function forceThrowValue(res: ThrowResult, value: number): ThrowResult {
  const k = (res.frameCount - 1) * 7;
  const f = res.frames;
  const shown = readTopFace({ x: f[k + 3], y: f[k + 4], z: f[k + 5], w: f[k + 6] }).value;
  if (shown === value) return res.value === value ? res : { ...res, value };
  const from = FACES.find((x) => x.value === value)!.n;
  const to = FACES.find((x) => x.value === shown)!.n;
  const r = quatFromUnitVectors(from, to);
  const frames = new Float32Array(f);
  for (let i = 0; i < res.frameCount; i++) {
    const o = i * 7;
    const ax = f[o + 3], ay = f[o + 4], az = f[o + 5], aw = f[o + 6];
    // q' = q × r : rotation appliquée dans le repère propre du dé.
    frames[o + 3] = aw * r.x + ax * r.w + ay * r.z - az * r.y;
    frames[o + 4] = aw * r.y - ax * r.z + ay * r.w + az * r.x;
    frames[o + 5] = aw * r.z + ax * r.y - ay * r.x + az * r.w;
    frames[o + 6] = aw * r.w - ax * r.x - ay * r.y - az * r.z;
  }
  return { ...res, frames, value };
}

