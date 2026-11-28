/**
 * Géométrie partagée entre le rendu, la physique et le serveur (unités : cm).
 * Repère « plateau » : origine au centre du plateau, y vers le haut, au niveau de la table.
 */
import { gridPosition } from './board';
import type { Tray } from '../physics/dice';
import { Color, GameState } from './types';

export const CELL = 2.6;
export const BOARD_SIZE = 42;
export const BOARD_THICKNESS = 2.2;
export const BOARD_TOP = BOARD_THICKNESS;
export const PAWN_RADIUS = 0.92;
export const PAWN_HEIGHT = 2.5;
/** Rayon des arêtes arrondies du plateau. */
export const BOARD_EDGE_RADIUS = 0.45;
/** Table visible (carré centré sur le plateau). */
export const TABLE_EXTENT = 240;
/** Épaisseur des bords de la piste de dés et rayon de leurs arêtes. */
export const TRAY_WALL = 1.2;
export const TRAY_EDGE_RADIUS = 0.35;

/** Piste de dés bordée, posée sur la table devant le plateau (repère monde). */
export const DICE_TRAY: Tray = { cx: 0, cz: 31, halfX: 15, halfZ: 7, floorY: 0.6, wallHeight: 2.4, floor: 'felt' };
/** Mode adresse : le dé est lancé sur le plateau (repère plateau). */
export const BOARD_TRAY: Tray = { cx: 0, cz: 0, halfX: 20.2, halfZ: 20.2, floorY: BOARD_TOP, wallHeight: 0.8, floor: 'board' };

export function gridToBoard(gx: number, gy: number): [number, number] {
  return [(gx - 7.5) * CELL, (gy - 7.5) * CELL];
}

export interface PawnSpot {
  color: Color;
  pawn: number;
  x: number;
  z: number;
}

/** Position de chaque pion dans le repère plateau, avec décalage quand plusieurs pions partagent une case. */
export function layoutPawns(s: GameState): PawnSpot[] {
  const spots: PawnSpot[] = [];
  const groups = new Map<string, PawnSpot[]>();
  for (const p of s.config.players) {
    s.pawns[p.color].forEach((prog, i) => {
      const [gx, gy] = gridPosition(p.color, prog, i);
      const [x, z] = gridToBoard(gx, gy);
      const spot = { color: p.color, pawn: i, x, z };
      spots.push(spot);
      if (prog >= 0 && prog < 56) {
        const key = `${x.toFixed(2)},${z.toFixed(2)}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(spot);
      }
    });
  }
  const offsets = [
    [],
    [[0, 0]],
    [[-0.5, -0.5], [0.5, 0.5]],
    [[-0.55, -0.45], [0.55, -0.45], [0, 0.55]],
    [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]],
  ];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const offs = offsets[Math.min(g.length, 4)];
    g.forEach((sp, i) => {
      const o = offs[i % offs.length];
      sp.x += o[0];
      sp.z += o[1];
    });
  }
  return spots;
}

export function pawnId(c: Color, i: number) {
  return `${c}:${i}`;
}

/** Obstacles pour la physique en mode adresse (pions sur le circuit seulement). */
export function pawnObstacles(s: GameState) {
  return layoutPawns(s)
    .filter((sp) => {
      const prog = s.pawns[sp.color][sp.pawn];
      return prog > 0 && prog < 56;
    })
    .map((sp) => ({ id: pawnId(sp.color, sp.pawn), x: sp.x, y: BOARD_TOP, z: sp.z, radius: PAWN_RADIUS, height: PAWN_HEIGHT }));
}
