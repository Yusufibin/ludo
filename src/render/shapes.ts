/**
 * Géométries des objets, sans dépendance au navigateur : utilisées par le rendu (objects.ts)
 * et exportées telles quelles pour le précalcul de l'éclairage dans Blender (scripts/assets/scene_export.ts).
 * Unités : cm.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BOARD_SIZE, BOARD_THICKNESS, DICE_TRAY, PAWN_HEIGHT, PAWN_RADIUS, TRAY_EDGE_RADIUS, TRAY_WALL } from '../core/layout';
import { mulberry32 } from '../core/rng';
import { DIE_SIZE } from '../physics/constants';

// ------------------------------------------------------------------ plateau

/** Coins du plateau arrondis en plan, arêtes chanfreinées (dessus et dessous). */
export const BOARD_CORNER_RADIUS = 1.0;
export const BOARD_CHAMFER = 0.25;

function roundedRect(half: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-half + r, -half);
  s.lineTo(half - r, -half);
  s.absarc(half - r, -half + r, r, -Math.PI / 2, 0, false);
  s.lineTo(half, half - r);
  s.absarc(half - r, half - r, r, 0, Math.PI / 2, false);
  s.lineTo(-half + r, half);
  s.absarc(-half + r, half - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-half, -half + r);
  s.absarc(-half + r, -half + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}

/** Corps du plateau : de y = 0 à BOARD_THICKNESS, UV de 0 à 1 sur BOARD_SIZE (bois répété ensuite). */
export function boardBodyGeometry(): THREE.BufferGeometry {
  const c = BOARD_CHAMFER;
  const g = new THREE.ExtrudeGeometry(roundedRect(BOARD_SIZE / 2 - c, BOARD_CORNER_RADIUS - c), {
    depth: BOARD_THICKNESS - 2 * c,
    bevelEnabled: true,
    bevelThickness: c,
    bevelSize: c,
    bevelSegments: 1, // chanfrein droit
    curveSegments: 6,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, c, 0);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / BOARD_SIZE + 0.5, uv.getY(i) / BOARD_SIZE + 0.5);
  g.computeVertexNormals();
  return g;
}

/**
 * Dessus du plateau (reçoit la texture composée sur BOARD_SIZE) : la partie plate, à l'intérieur du chanfrein.
 * UV à l'échelle exacte de la texture (u = x / BOARD_SIZE + 0,5), donc cases et pions alignés.
 */
export function boardTopGeometry(): THREE.BufferGeometry {
  const c = BOARD_CHAMFER;
  const g = new THREE.ShapeGeometry(roundedRect(BOARD_SIZE / 2 - c, BOARD_CORNER_RADIUS - c), 6);
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / BOARD_SIZE + 0.5, uv.getY(i) / BOARD_SIZE + 0.5);
  g.rotateX(-Math.PI / 2);
  return g;
}

// ------------------------------------------------------------------ piste de dés

export function trayFrameGeometry(): THREE.BufferGeometry {
  const t = DICE_TRAY;
  const wall = TRAY_WALL;
  const h = t.wallHeight + t.floorY;
  const parts: THREE.BufferGeometry[] = [];
  const add = (w: number, d: number, x: number, z: number) => {
    const b = new RoundedBoxGeometry(w, h, d, 2, TRAY_EDGE_RADIUS);
    b.translate(x, h / 2, z);
    parts.push(b);
  };
  add(t.halfX * 2 + wall * 2, wall, t.cx, t.cz - t.halfZ - wall / 2);
  add(t.halfX * 2 + wall * 2, wall, t.cx, t.cz + t.halfZ + wall / 2);
  add(wall, t.halfZ * 2, t.cx - t.halfX - wall / 2, t.cz);
  add(wall, t.halfZ * 2, t.cx + t.halfX + wall / 2, t.cz);
  return mergeGeometries(parts)!;
}

export function trayBaseGeometry(): THREE.BufferGeometry {
  const t = DICE_TRAY;
  return new THREE.BoxGeometry(t.halfX * 2, t.floorY, t.halfZ * 2).translate(t.cx, t.floorY / 2 - 0.01, t.cz);
}

// ------------------------------------------------------------------ pion

/** Profil tourné d'un pion (cm) : socle à arête arrondie, gorge, col et tête tronquée. */
export function pawnProfile(): THREE.Vector2[] {
  const R = PAWN_RADIUS;
  const H = PAWN_HEIGHT;
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, 0.08)];
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n: number) => {
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
    }
  };
  // Socle : arête basse arrondie, flanc droit, arête haute arrondie.
  arc(R - 0.05, 0.13, 0.05, -Math.PI / 2, 0, 3);
  arc(R - 0.07, 0.24, 0.07, 0, Math.PI / 2, 4);
  // Gorge concave jusqu'à la taille, puis col (spline lisse, échantillonnage serré).
  const body = new THREE.SplineCurve([
    new THREE.Vector2(R * 0.9, 0.31),
    new THREE.Vector2(R * 0.74, 0.42),
    new THREE.Vector2(R * 0.57, 0.66),
    new THREE.Vector2(R * 0.45, 0.98),
    new THREE.Vector2(R * 0.38, 1.28),
    new THREE.Vector2(R * 0.375, 1.4),
  ]);
  pts.push(...body.getSpacedPoints(10).slice(1));
  // Col : bague à arêtes arrondies.
  arc(R * 0.47, 1.47, 0.06, -Math.PI * 0.75, 0, 3);
  arc(R * 0.5, 1.54, 0.05, 0, Math.PI * 0.5, 3);
  pts.push(new THREE.Vector2(R * 0.4, 1.61), new THREE.Vector2(R * 0.36, 1.66));
  // Tête sphérique, tronquée en haut par un méplat (motif gravé en option daltonisme).
  const hr = 0.44;
  const aTop = Math.acos(PAWN_TOP_RADIUS / hr);
  const hc = H - Math.sin(aTop) * hr;
  const a0 = -1.02;
  for (let i = 0; i <= 11; i++) {
    const a = a0 + (i / 11) * (aTop - a0);
    pts.push(new THREE.Vector2(Math.cos(a) * hr, hc + Math.sin(a) * hr));
  }
  pts.push(new THREE.Vector2(PAWN_TOP_RADIUS * 0.6, H), new THREE.Vector2(0, H));
  return pts;
}

export const PAWN_TOP_RADIUS = 0.3;

export function pawnGeometry(): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(pawnProfile(), 32);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ dé

/** Rayon des arêtes du dé. */
export const DIE_EDGE_RADIUS = 0.22;
/** Faces du dé dans l'ordre des groupes de BoxGeometry (+x, -x, +y, -y, +z, -z) : faces opposées = 7. */
export const DIE_FACE_VALUES = [2, 5, 1, 6, 3, 4];

export interface Pip {
  /** Centre dans la face, de 0 à 1 (x vers la droite, y vers le bas de l'image de la face). */
  x: number;
  y: number;
  /** Rayon, en fraction du côté de la face. */
  r: number;
}

const PIP_LAYOUT: Record<number, [number, number][]> = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.27, 0.27], [0.5, 0.5], [0.73, 0.73]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.27, 0.27], [0.73, 0.27], [0.5, 0.5], [0.27, 0.73], [0.73, 0.73]],
  6: [[0.27, 0.25], [0.73, 0.25], [0.27, 0.5], [0.73, 0.5], [0.27, 0.75], [0.73, 0.75]],
};

/**
 * Points percés à la main : jamais parfaitement alignés ni identiques. Partagé par la texture
 * (encre des points) et la géométrie (cuvettes), qui coïncident donc exactement.
 */
export function diePips(): Record<number, Pip[]> {
  const rng = mulberry32(19);
  const out: Record<number, Pip[]> = {};
  for (let v = 1; v <= 6; v++) {
    const r0 = v === 1 ? 0.12 : 0.085;
    out[v] = PIP_LAYOUT[v].map(([x, y]) => ({ x: x + (rng() - 0.5) * 0.022, y: y + (rng() - 0.5) * 0.022, r: r0 * (0.94 + rng() * 0.1) }));
  }
  return out;
}

/** Profondeur des cuvettes (cm) : environ 0,5 mm sur un dé de 16 mm. */
const PIP_DEPTH = 0.05;

/**
 * Dé aux arêtes arrondies dont les points sont réellement creusés : le centre plat de chaque face
 * est remplacé par une face percée (triangulée autour des trous) et une cuvette sphérique par point.
 * UV de chaque face dans [0, 1] (convention de RoundedBoxGeometry) ; `faceOf` donne la face de chaque sommet.
 */
export function carvedDieGeometry(pips: Record<number, Pip[]> = diePips(), ringSegments = 24, bowlRings = 4): { geometry: THREE.BufferGeometry; faceOf: Uint8Array } {
  const half = DIE_SIZE / 2;
  const flat = half - DIE_EDGE_RADIUS;
  const base = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, 4, DIE_EDGE_RADIUS);
  const P = base.attributes.position;
  const N = base.attributes.normal;
  const UV = base.attributes.uv;
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const face: number[] = [];
  const axes = ['x', 'y', 'z'] as const;
  const v3 = new THREE.Vector3();

  base.groups.forEach((grp, gi) => {
    const axis = axes[gi >> 1];
    const sign = gi % 2 === 0 ? 1 : -1;
    const normal = new THREE.Vector3().setComponent(gi >> 1, sign);
    // Triangles du centre plat (supprimés) : leurs sommets donnent la correspondance UV → position.
    const corners: { p: THREE.Vector3; u: number; v: number }[] = [];
    for (let i = grp.start; i < grp.start + grp.count; i += 3) {
      let central = true;
      for (let k = 0; k < 3; k++) {
        v3.fromBufferAttribute(P, i + k);
        for (const a of axes) if (a !== axis && Math.abs(v3[a]) > flat + 1e-6) central = false;
        if (Math.abs(v3[axis] - sign * half) > 1e-6) central = false;
      }
      if (central) {
        for (let k = 0; k < 3; k++) corners.push({ p: new THREE.Vector3().fromBufferAttribute(P, i + k), u: UV.getX(i + k), v: UV.getY(i + k) });
        continue;
      }
      for (let k = 0; k < 3; k++) {
        pos.push(P.getX(i + k), P.getY(i + k), P.getZ(i + k));
        nor.push(N.getX(i + k), N.getY(i + k), N.getZ(i + k));
        uvs.push(UV.getX(i + k), UV.getY(i + k));
        face.push(gi);
      }
    }
    // Application affine uv → position sur la face (exacte : UV linéaires sur la partie plate).
    const c0 = corners.reduce((a, b) => (b.u + b.v < a.u + a.v ? b : a));
    const cu = corners.reduce((a, b) => (Math.abs(b.v - c0.v) < 1e-6 && b.u > a.u ? b : a), c0);
    const cv = corners.reduce((a, b) => (Math.abs(b.u - c0.u) < 1e-6 && b.v > a.v ? b : a), c0);
    const eu = cu.p.clone().sub(c0.p).divideScalar(cu.u - c0.u);
    const ev = cv.p.clone().sub(c0.p).divideScalar(cv.v - c0.v);
    const at = (u: number, v: number, depth = 0) =>
      c0.p.clone().addScaledVector(eu, u - c0.u).addScaledVector(ev, v - c0.v).addScaledVector(normal, -depth);
    const uvPerCm = 1 / eu.length();
    const u0 = c0.u, u1 = cu.u, v0 = c0.v, v1 = cv.v;

    // Face percée : contour = centre plat, trous = points (cercles en UV, donc cercles sur la face).
    const value = DIE_FACE_VALUES[gi];
    const holes: THREE.Vector2[][] = [];
    const rings: { cu: number; cv: number; ru: number }[] = [];
    for (const pip of pips[value]) {
      const pc = { cu: pip.x, cv: 1 - pip.y, ru: pip.r };
      rings.push(pc);
      const ring: THREE.Vector2[] = [];
      for (let s = 0; s < ringSegments; s++) {
        const a = (s / ringSegments) * Math.PI * 2;
        ring.push(new THREE.Vector2(pc.cu + Math.cos(a) * pc.ru, pc.cv + Math.sin(a) * pc.ru));
      }
      holes.push(ring);
    }
    const contour = [new THREE.Vector2(u0, v0), new THREE.Vector2(u1, v0), new THREE.Vector2(u1, v1), new THREE.Vector2(u0, v1)];
    const all = [...contour, ...holes.flat()];
    const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
    const pushVert = (p: THREE.Vector3, n: THREE.Vector3, u: number, v: number) => {
      pos.push(p.x, p.y, p.z);
      nor.push(n.x, n.y, n.z);
      uvs.push(u, v);
      face.push(gi);
    };
    const outward = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => b.clone().sub(a).cross(c.clone().sub(a)).dot(normal) > 0;
    for (const [a, b, c] of tris) {
      const pa = at(all[a].x, all[a].y), pb = at(all[b].x, all[b].y), pc = at(all[c].x, all[c].y);
      const order = outward(pa, pb, pc) ? [a, b, c] : [a, c, b];
      for (const k of order) pushVert(at(all[k].x, all[k].y), normal, all[k].x, all[k].y);
    }
    // Cuvettes : calotte sphérique, du bord du trou (profondeur 0) au fond (PIP_DEPTH).
    for (const pc of rings) {
      const r = pc.ru / uvPerCm;
      const Rs = (r * r + PIP_DEPTH * PIP_DEPTH) / (2 * PIP_DEPTH);
      // Sphère centrée au-dessus de la face : son bas affleure à PIP_DEPTH, son cercle de rayon r à la face.
      const center = at(pc.cu, pc.cv).addScaledVector(normal, Rs - PIP_DEPTH);
      const thetaRim = Math.asin(r / Rs);
      const ringPoint = (k: number, s: number) => {
        // k = 0 : bord du trou ; k = bowlRings : fond de la cuvette.
        const theta = thetaRim * (1 - k / bowlRings);
        const rho = Math.sin(theta) * Rs * uvPerCm;
        const a = (s / ringSegments) * Math.PI * 2;
        const u = pc.cu + Math.cos(a) * rho;
        const v = pc.cv + Math.sin(a) * rho;
        const p = at(u, v, Rs * Math.cos(theta) - (Rs - PIP_DEPTH)); // 0 au bord, PIP_DEPTH au fond
        const n = center.clone().sub(p).normalize();
        return { p, n, u, v };
      };
      for (let k = 0; k < bowlRings; k++) {
        for (let s = 0; s < ringSegments; s++) {
          const a = ringPoint(k, s), b = ringPoint(k, (s + 1) % ringSegments), c = ringPoint(k + 1, s), d = ringPoint(k + 1, (s + 1) % ringSegments);
          const quads = k === bowlRings - 1 ? [[a, b, c]] : [[a, b, c], [b, d, c]];
          for (const q of quads) {
            const ord = outward(q[0].p, q[1].p, q[2].p) ? q : [q[0], q[2], q[1]];
            for (const w of ord) pushVert(w.p, w.n, w.u, w.v);
          }
        }
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return { geometry, faceOf: Uint8Array.from(face) };
}
