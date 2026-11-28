import { BASE, COLORS, FINISH, GameState } from './types';

export function serialize(s: GameState): string {
  return JSON.stringify(s);
}

/** Relit un état sauvegardé, en vérifiant sa cohérence. Renvoie null si invalide. */
export function deserialize(json: string): GameState | null {
  try {
    const s = JSON.parse(json) as GameState;
    if (s.version !== 1 || !s.config || !Array.isArray(s.config.players)) return null;
    if (s.config.players.length < 2 || s.config.players.length > 4) return null;
    if (s.turn < 0 || s.turn >= s.config.players.length) return null;
    if (!['roll', 'move', 'over'].includes(s.phase)) return null;
    for (const p of s.config.players) {
      if (!COLORS.includes(p.color)) return null;
      const arr = s.pawns[p.color];
      if (!Array.isArray(arr) || arr.length !== s.config.pawnsPerPlayer) return null;
      if (arr.some((v) => !Number.isInteger(v) || v < BASE || v > FINISH)) return null;
    }
    if (s.phase === 'move' && (!s.dice || !Array.isArray(s.legalMoves) || s.legalMoves.length === 0)) return null;
    return s;
  } catch {
    return null;
  }
}
