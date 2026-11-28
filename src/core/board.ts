import { BASE, Color, COLORS, FINISH, HOME_START, LAST_TRACK, Progress, TRACK_LEN } from './types';

/** Cases du circuit (grille 15x15, col/row), en partant de la case de départ rouge, sens horaire. */
export const TRACK_CELLS: [number, number][] = (() => {
  const c: [number, number][] = [];
  for (let x = 1; x <= 5; x++) c.push([x, 6]);
  for (let y = 5; y >= 0; y--) c.push([6, y]);
  c.push([7, 0]);
  for (let y = 0; y <= 5; y++) c.push([8, y]);
  for (let x = 9; x <= 14; x++) c.push([x, 6]);
  c.push([14, 7]);
  for (let x = 14; x >= 9; x--) c.push([x, 8]);
  for (let y = 9; y <= 14; y++) c.push([8, y]);
  c.push([7, 14]);
  for (let y = 14; y >= 9; y--) c.push([6, y]);
  for (let x = 5; x >= 0; x--) c.push([x, 8]);
  c.push([0, 7]);
  c.push([0, 6]);
  return c;
})();

export const START_INDEX: Record<Color, number> = { red: 0, green: 13, yellow: 26, blue: 39 };
export const SAFE_INDICES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

export const HOME_CELLS: Record<Color, [number, number][]> = {
  red: [1, 2, 3, 4, 5].map((x) => [x, 7] as [number, number]),
  green: [1, 2, 3, 4, 5].map((y) => [7, y] as [number, number]),
  yellow: [13, 12, 11, 10, 9].map((x) => [x, 7] as [number, number]),
  blue: [13, 12, 11, 10, 9].map((y) => [7, y] as [number, number]),
};

/** Coin de la base (col/row du coin haut-gauche de la zone 6x6). */
export const BASE_CORNER: Record<Color, [number, number]> = {
  red: [0, 0],
  green: [9, 0],
  yellow: [9, 9],
  blue: [0, 9],
};

/** Index absolu sur le circuit, ou null si le pion n'est pas sur le circuit. */
export function trackIndex(color: Color, p: Progress): number | null {
  if (p < 0 || p > LAST_TRACK) return null;
  return (START_INDEX[color] + p) % TRACK_LEN;
}

export function isSafeIndex(idx: number): boolean {
  return SAFE_INDICES.has(idx);
}

/** Position en coordonnées de grille (col, row), au centre de la case. */
export function gridPosition(color: Color, p: Progress, pawn: number): [number, number] {
  if (p === BASE) {
    const [cx, cy] = BASE_CORNER[color];
    const off = [
      [1.75, 1.75],
      [4.25, 1.75],
      [1.75, 4.25],
      [4.25, 4.25],
    ][pawn % 4];
    return [cx + off[0], cy + off[1]];
  }
  if (p >= FINISH) {
    // Dans le triangle central de sa couleur.
    const ci = COLORS.indexOf(color);
    const dir = [
      [-1, 0],
      [0, -1],
      [1, 0],
      [0, 1],
    ][ci];
    const perp = [-dir[1], dir[0]];
    const [d, t] = [
      [1.2, -0.72],
      [1.2, 0],
      [1.2, 0.72],
      [0.55, 0],
    ][pawn % 4];
    return [7.5 + dir[0] * d + perp[0] * t, 7.5 + dir[1] * d + perp[1] * t];
  }
  if (p >= HOME_START) {
    const [x, y] = HOME_CELLS[color][p - HOME_START];
    return [x + 0.5, y + 0.5];
  }
  const [x, y] = TRACK_CELLS[trackIndex(color, p)!];
  return [x + 0.5, y + 0.5];
}
