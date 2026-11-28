import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BOARD_SIZE, BOARD_THICKNESS, PAWN_HEIGHT, PAWN_RADIUS } from '../src/core/layout';
import { DIE_SIZE } from '../src/physics/constants';
import { boardBodyGeometry, boardTopGeometry, carvedDieGeometry, diePips, DIE_FACE_VALUES, pawnGeometry } from '../src/render/shapes';

const triangles = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.attributes.position.count) / 3;

describe('dé aux points creusés', () => {
  const { geometry: g, faceOf } = carvedDieGeometry();
  const p = g.attributes.position;
  const n = g.attributes.normal;

  it('est un maillage fermé (chaque arête est partagée par deux triangles)', () => {
    const key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 1e5)).join(',');
    const edges = new Map<string, number>();
    for (let i = 0; i < p.count; i += 3)
      for (let k = 0; k < 3; k++) {
        const a = key(i + k);
        const b = key(i + ((k + 1) % 3));
        const e = a < b ? a + '|' + b : b + '|' + a;
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    expect([...edges.values()].filter((c) => c !== 2)).toEqual([]);
  });

  it('a tous ses triangles tournés vers l’extérieur', () => {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), s = new THREE.Vector3(), t = new THREE.Vector3();
    let flipped = 0;
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i);
      b.fromBufferAttribute(p, i + 1);
      c.fromBufferAttribute(p, i + 2);
      const gn = b.clone().sub(a).cross(c.clone().sub(a));
      s.fromBufferAttribute(n, i).add(t.fromBufferAttribute(n, i + 1)).add(t.fromBufferAttribute(n, i + 2));
      if (gn.lengthSq() > 1e-18 && gn.dot(s) <= 0) flipped++;
    }
    expect(flipped).toBe(0);
  });

  it('garde la taille du dé physique et creuse chaque face d’environ 0,5 mm', () => {
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(DIE_SIZE / 2, 5);
    expect(g.boundingBox!.min.y).toBeCloseTo(-DIE_SIZE / 2, 5);
    const deepest = new Array(6).fill(0);
    for (let i = 0; i < p.count; i++) {
      const f = faceOf[i];
      const sign = f % 2 ? -1 : 1;
      const c = [p.getX(i), p.getY(i), p.getZ(i)];
      const inFlat = c.every((v, ax) => ax === f >> 1 || Math.abs(v) < DIE_SIZE / 2 - 0.22);
      if (inFlat) deepest[f] = Math.max(deepest[f], DIE_SIZE / 2 - sign * c[f >> 1]);
    }
    for (const d of deepest) expect(d).toBeCloseTo(0.05, 3);
  });

  it('a autant de cuvettes que de points peints, et des faces opposées qui font 7', () => {
    const pips = diePips();
    for (let v = 1; v <= 6; v++) expect(pips[v].length).toBe(v);
    for (let f = 0; f < 6; f += 2) expect(DIE_FACE_VALUES[f] + DIE_FACE_VALUES[f + 1]).toBe(7);
  });

  it('reste dans le budget de triangles', () => {
    expect(triangles(g)).toBeLessThan(8000);
  });
});

describe('plateau et pion', () => {
  it('le dessus du plateau porte la texture à l’échelle exacte (cases alignées sur les pions)', () => {
    const top = boardTopGeometry();
    const tp = top.attributes.position;
    const tu = top.attributes.uv;
    for (let i = 0; i < tp.count; i++) {
      expect(tu.getX(i)).toBeCloseTo(tp.getX(i) / BOARD_SIZE + 0.5, 6);
      expect(tu.getY(i)).toBeCloseTo(-tp.getZ(i) / BOARD_SIZE + 0.5, 6);
    }
  });

  it('le corps du plateau garde ses cotes', () => {
    const g = boardBodyGeometry();
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x).toBeCloseTo(BOARD_SIZE / 2, 5);
    expect(g.boundingBox!.min.y).toBeCloseTo(0, 5);
    expect(g.boundingBox!.max.y).toBeCloseTo(BOARD_THICKNESS, 5);
  });

  it('le pion garde ses cotes et reste léger (16 pions instanciés)', () => {
    const g = pawnGeometry();
    g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(PAWN_HEIGHT, 5);
    expect(g.boundingBox!.max.x).toBeLessThanOrEqual(PAWN_RADIUS + 1e-6);
    expect(triangles(g)).toBeLessThan(3000);
  });
});
