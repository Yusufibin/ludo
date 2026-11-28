/**
 * Simulation physique du dé (Rapier, build déterministe).
 * Unités : centimètres, secondes. Aucune dépendance au rendu : ce module tourne aussi côté serveur.
 *
 * Le lancer est entièrement précalculé puis rejoué image par image par le rendu.
 * Avantages : résultat connu immédiatement, relance automatique invisible pour les règles,
 * replay exact, et validation par le serveur en ligne (même graine + même geste = même lancer).
 *
 * Déterminisme : les conditions initiales sont dérivées de la graine sans fonctions
 * transcendantes (sin/cos ne sont pas garantis identiques d'un moteur JS à l'autre),
 * seulement + - * / et sqrt, qui sont exacts en IEEE 754.
 */
import RAPIER from '@dimforge/rapier3d-deterministic-compat';
import { mulberry32 } from '../core/rng';

import { DIE_SIZE } from './constants';
export { DIE_SIZE };
const DIE_HALF = DIE_SIZE / 2;
const DIE_RADIUS = 0.16;
export const PHYS_HZ = 120;
export const FRAME_HZ = 60;
const MAX_SECONDS = 7;

export type Surface = 'felt' | 'wood' | 'pawn' | 'board';

export interface Tray {
  cx: number;
  cz: number;
  halfX: number;
  halfZ: number;
  floorY: number;
  wallHeight: number;
  floor: Surface;
  /** Murs invisibles (mode à plat) : n'émettent pas de son de bois. */
  invisibleWalls?: boolean;
}

export interface Obstacle {
  id: string;
  x: number;
  y: number; // base
  z: number;
  radius: number;
  height: number;
}

export interface ThrowInput {
  seed: number;
  /** Direction du lancer dans le plan de la table (normalisée ou non). */
  dirX: number;
  dirZ: number;
  /** Force du geste, plafonnée à [0, 1]. */
  power: number;
}

export interface Impact {
  frame: number;
  speed: number;
  surface: Surface;
}

export interface ThrowResult {
  value: number;
  /** 7 floats par image : x, y, z, qx, qy, qz, qw. */
  frames: Float32Array;
  frameCount: number;
  impacts: Impact[];
  /** Trajectoires des pions bousculés (mode adresse). */
  obstacleFrames: Record<string, Float32Array>;
  displaced: string[];
  rethrows: number;
  /** Indices d'images où le dé est ramassé et relancé. */
  rethrowFrames: number[];
}

let ready: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  if (!ready) ready = RAPIER.init();
  return ready;
}

/** Normales locales des faces et leur valeur. Faces opposées : total 7. */
export const FACES: { n: [number, number, number]; value: number }[] = [
  { n: [0, 1, 0], value: 1 },
  { n: [0, -1, 0], value: 6 },
  { n: [1, 0, 0], value: 2 },
  { n: [-1, 0, 0], value: 5 },
  { n: [0, 0, 1], value: 3 },
  { n: [0, 0, -1], value: 4 },
];

function rotate(q: { x: number; y: number; z: number; w: number }, v: [number, number, number]): [number, number, number] {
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

function quantize(x: number) {
  return Math.round(x * 1000) / 1000;
}

/** Normalise l'entrée du geste : plafonne la force, quantifie pour l'échange réseau. */
export function sanitizeInput(i: ThrowInput): ThrowInput {
  let dx = Number.isFinite(i.dirX) ? i.dirX : 0;
  let dz = Number.isFinite(i.dirZ) ? i.dirZ : -1;
  const l = Math.sqrt(dx * dx + dz * dz);
  if (l < 1e-6) {
    dx = 0;
    dz = -1;
  } else {
    dx /= l;
    dz /= l;
  }
  const p = Math.min(1, Math.max(0, Number.isFinite(i.power) ? i.power : 0.5));
  return { seed: i.seed >>> 0, dirX: quantize(dx), dirZ: quantize(dz), power: quantize(p) };
}

function buildWorld(tray: Tray, obstacles: Obstacle[], surfaces: Map<number, Surface>, wallFriction = 0.35) {
  const world = new RAPIER.World({ x: 0, y: -981, z: 0 });
  // lengthUnit laissé à 1 : tolérances plus fines, adaptées à un dé de 1,6 cm (testé plus naturel que 100).
  world.lengthUnit = 1;
  world.timestep = 1 / PHYS_HZ;
  world.numSolverIterations = 8;

  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  const floorFriction = tray.floor === 'felt' ? 0.55 : 0.4;
  const floorRest = tray.floor === 'felt' ? 0.3 : 0.45;
  const floor = world.createCollider(
    RAPIER.ColliderDesc.cuboid(tray.halfX + 2, 1, tray.halfZ + 2)
      .setTranslation(tray.cx, tray.floorY - 1, tray.cz)
      .setFriction(floorFriction)
      .setRestitution(floorRest),
    ground,
  );
  surfaces.set(floor.handle, tray.floor);
  const t = 1;
  const h = tray.wallHeight + 20; // murs hauts : le dé ne sort jamais de la piste
  const walls: [number, number, number, number, number, number][] = [
    [tray.cx, tray.floorY + h / 2, tray.cz - tray.halfZ - t, tray.halfX + t, h / 2, t],
    [tray.cx, tray.floorY + h / 2, tray.cz + tray.halfZ + t, tray.halfX + t, h / 2, t],
    [tray.cx - tray.halfX - t, tray.floorY + h / 2, tray.cz, t, h / 2, tray.halfZ + t],
    [tray.cx + tray.halfX + t, tray.floorY + h / 2, tray.cz, t, h / 2, tray.halfZ + t],
  ];
  for (const [x, y, z, hx, hy, hz] of walls) {
    const c = world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(wallFriction).setRestitution(0.45),
      ground,
    );
    surfaces.set(c.handle, tray.invisibleWalls ? tray.floor : 'wood');
  }
  // Plafond pour empêcher les envols.
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(tray.halfX + 2, 1, tray.halfZ + 2).setTranslation(tray.cx, tray.floorY + h + 1, tray.cz),
    ground,
  );

  const obs = obstacles.map((o) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(o.x, o.y + o.height / 2 + 0.001, o.z)
        .setLinearDamping(1.5)
        .setAngularDamping(1.5),
    );
    const c = world.createCollider(
      RAPIER.ColliderDesc.cylinder(o.height / 2, o.radius).setDensity(0.5).setFriction(0.35).setRestitution(0.2),
      body,
    );
    surfaces.set(c.handle, 'pawn');
    return { o, body };
  });
  return { world, obs };
}

function simulateOnce(input: ThrowInput, tray: Tray, obstacles: Obstacle[], attempt: number) {
  const rng = mulberry32((input.seed ^ Math.imul(attempt + 1, 0x9e3779b1)) >>> 0);
  const surfaces = new Map<number, Surface>();
  const { world, obs } = buildWorld(tray, obstacles, surfaces);

  const dx = input.dirX;
  const dz = input.dirZ;
  // Point de départ : côté opposé à la direction du lancer.
  const ax = Math.abs(dx) > 1e-6 ? tray.halfX / Math.abs(dx) : Infinity;
  const az = Math.abs(dz) > 1e-6 ? tray.halfZ / Math.abs(dz) : Infinity;
  const reach = Math.max(0, Math.min(ax, az) - 1.6);
  const lateral = (rng() - 0.5) * 3;
  const clampX = (v: number) => Math.min(tray.cx + tray.halfX - 1.2, Math.max(tray.cx - tray.halfX + 1.2, v));
  const clampZ = (v: number) => Math.min(tray.cz + tray.halfZ - 1.2, Math.max(tray.cz - tray.halfZ + 1.2, v));
  const sx = clampX(tray.cx - dx * reach - dz * lateral);
  const sz = clampZ(tray.cz - dz * reach + dx * lateral);
  const sy = tray.floorY + 8 + rng() * 4; // lâché depuis la main

  // Orientation initiale aléatoire (quaternion normalisé, sans trigonométrie).
  let qx = rng() * 2 - 1,
    qy = rng() * 2 - 1,
    qz = rng() * 2 - 1,
    qw = rng() * 2 - 1;
  const ql = Math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) || 1;
  qx /= ql;
  qy /= ql;
  qz /= ql;
  qw /= ql;

  const speed = 45 + input.power * 95; // force plafonnée
  const jitter = 0.15;
  const vx = (dx + (rng() - 0.5) * jitter) * speed;
  const vz = (dz + (rng() - 0.5) * jitter) * speed;
  const vy = -10 + rng() * 25;
  const spin = 20 + input.power * 20;

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(sx, sy, sz)
      .setRotation({ x: qx, y: qy, z: qz, w: qw })
      .setLinvel(vx, vy, vz)
      .setAngvel({ x: (rng() - 0.5) * 2 * spin, y: (rng() - 0.5) * 2 * spin, z: (rng() - 0.5) * 2 * spin })
      .setCcdEnabled(true)
      .setCanSleep(false)
      .setLinearDamping(0.05)
      .setAngularDamping(0.12),
  );
  const dieCol = world.createCollider(
    RAPIER.ColliderDesc.roundCuboid(DIE_HALF - DIE_RADIUS, DIE_HALF - DIE_RADIUS, DIE_HALF - DIE_RADIUS, DIE_RADIUS)
      .setDensity(1.2)
      .setFriction(0.5)
      .setRestitution(0.35)
      .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS),
    body,
  );
  const queue = new RAPIER.EventQueue(true);

  const maxFrames = MAX_SECONDS * FRAME_HZ;
  const sub = PHYS_HZ / FRAME_HZ;
  const frames: number[] = [];
  const obsFrames: number[][] = obs.map(() => []);
  const impacts: Impact[] = [];
  const lastImpact = new Map<Surface, number>();
  let still = 0;
  let frame = 0;
  for (; frame < maxFrames; frame++) {
    for (let s = 0; s < sub; s++) {
      world.step(queue);
      queue.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        const other = h1 === dieCol.handle ? h2 : h1;
        const surf = surfaces.get(other);
        if (!surf) return;
        const v = body.linvel();
        const sp = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
        const last = lastImpact.get(surf) ?? -99;
        if (sp > 6 && frame - last > 2) {
          impacts.push({ frame, speed: sp, surface: surf });
          lastImpact.set(surf, frame);
        }
      });
    }
    const p = body.translation();
    const r = body.rotation();
    frames.push(p.x, p.y, p.z, r.x, r.y, r.z, r.w);
    obs.forEach(({ body: b }, i) => {
      const op = b.translation();
      const orr = b.rotation();
      obsFrames[i].push(op.x, op.y, op.z, orr.x, orr.y, orr.z, orr.w);
    });
    const lv = body.linvel();
    const av = body.angvel();
    const e = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z + (av.x * av.x + av.y * av.y + av.z * av.z) * 4;
    if (e < 0.5) still++;
    else still = 0;
    if (still > 12) {
      frame++;
      break;
    }
  }
  const settled = still > 12;
  const { value, flatness } = readTopFace(body.rotation());

  const displaced: string[] = [];
  const obstacleFrames: Record<string, Float32Array> = {};
  obs.forEach(({ o, body: b }, i) => {
    const p = b.translation();
    const moved = Math.hypot(p.x - o.x, p.z - o.z);
    const up = rotate(b.rotation(), [0, 1, 0])[1];
    let maxMove = 0;
    const f = obsFrames[i];
    for (let k = 0; k < f.length; k += 7) maxMove = Math.max(maxMove, Math.abs(f[k] - o.x) + Math.abs(f[k + 2] - o.z));
    if (maxMove > 0.05) obstacleFrames[o.id] = new Float32Array(f);
    if (moved > 0.9 || up < 0.8) displaced.push(o.id);
  });
  world.free();
  queue.free();
  return { frames, impacts, value, ok: settled && flatness > 0.94, displaced, obstacleFrames };
}

/**
 * Lance le dé. Si le dé finit en biais (coincé contre un bord ou un pion) ou ne s'arrête pas,
 * il est relancé automatiquement avec une graine dérivée.
 */
export function simulateThrow(rawInput: ThrowInput, tray: Tray, obstacles: Obstacle[] = []): ThrowResult {
  const input = sanitizeInput(rawInput);
  const all: number[] = [];
  const impacts: Impact[] = [];
  const rethrowFrames: number[] = [];
  let attempt = 0;
  let res = simulateOnce(input, tray, obstacles, attempt);
  const displaced = new Set(res.displaced);
  const obstacleFrames = { ...res.obstacleFrames };
  for (;;) {
    const offset = all.length / 7;
    for (const im of res.impacts) impacts.push({ ...im, frame: im.frame + offset });
    for (let i = 0; i < res.frames.length; i++) all.push(res.frames[i]);
    if (res.ok || attempt >= 4) break;
    attempt++;
    rethrowFrames.push(all.length / 7);
    // Les relances ignorent les pions (ils ont déjà été bousculés une fois).
    res = simulateOnce(input, tray, [], attempt);
  }
  return {
    value: res.value,
    frames: new Float32Array(all),
    frameCount: all.length / 7,
    impacts,
    obstacleFrames,
    displaced: [...displaced],
    rethrows: attempt,
    rethrowFrames,
  };
}
