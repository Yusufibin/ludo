import {
  BASE,
  Color,
  Difficulty,
  FINISH,
  GameState,
  HOME_START,
  LAST_TRACK,
  Move,
  Personality,
  isSafeIndex,
  trackIndex,
} from '../core';

export interface Weights {
  capture: number;
  exit: number;
  finish: number;
  home: number;
  safe: number;
  danger: number;
  escape: number;
  progress: number;
  chase: number;
  grudge: number;
}

export const PERSONALITIES: Record<Personality, Weights> = {
  prudent: { capture: 1.0, exit: 0.8, finish: 1.2, home: 1.0, safe: 0.7, danger: 1.8, escape: 1.3, progress: 0.3, chase: 0.1, grudge: 1 },
  agressif: { capture: 2.2, exit: 0.9, finish: 0.8, home: 0.6, safe: 0.2, danger: 0.5, escape: 0.4, progress: 0.3, chase: 0.9, grudge: 1 },
  rancunier: { capture: 1.6, exit: 0.8, finish: 0.9, home: 0.8, safe: 0.4, danger: 0.9, escape: 0.7, progress: 0.3, chase: 0.5, grudge: 2.5 },
  opportuniste: { capture: 1.4, exit: 1.0, finish: 1.4, home: 1.2, safe: 0.5, danger: 1.0, escape: 0.9, progress: 0.5, chase: 0.3, grudge: 1 },
};

export const PERSONALITY_LABEL: Record<Personality, string> = {
  prudent: 'Prudent',
  agressif: 'Agressif',
  rancunier: 'Rancunier',
  opportuniste: 'Opportuniste',
};

/** Probabilité approximative qu'un adversaire atteigne la case absolue `idx` au prochain tour. */
export function threatAt(s: GameState, me: Color, idx: number): number {
  if (isSafeIndex(idx)) return 0;
  let p = 0;
  for (const pl of s.config.players) {
    if (pl.color === me) continue;
    for (const q of s.pawns[pl.color]) {
      if (q < 0 || q > LAST_TRACK) continue;
      for (let d = 1; d <= 6; d++) {
        if (q + d > LAST_TRACK) break;
        if (trackIndex(pl.color, q + d) === idx) p += 1 / 6;
      }
    }
  }
  return Math.min(1, p);
}

/** Cibles adverses à portée (1 à 6 cases devant) depuis la case `idx`, pondérées. */
function chaseTargets(s: GameState, me: Color, myProg: number, weightFor: (c: Color) => number): number {
  if (myProg < 0 || myProg > LAST_TRACK) return 0;
  let v = 0;
  for (let d = 1; d <= 6; d++) {
    if (myProg + d > LAST_TRACK) break;
    const idx = trackIndex(me, myProg + d)!;
    if (isSafeIndex(idx)) continue;
    for (const pl of s.config.players) {
      if (pl.color === me) continue;
      s.pawns[pl.color].forEach((q) => {
        if (trackIndex(pl.color, q) === idx) v += weightFor(pl.color) / 6;
      });
    }
  }
  return v;
}

export function scoreMove(s: GameState, m: Move, w: Weights): number {
  const me = m.color;
  const grudge = s.grudges[me];
  const victimW = (c: Color) => (c === grudge ? w.grudge : 1);
  let score = 0;
  for (const c of m.captures) {
    const prog = s.pawns[c.color][c.pawn];
    score += w.capture * (0.6 + prog / 50) * victimW(c.color);
  }
  if (m.from === BASE) score += w.exit;
  if (m.to === FINISH) score += w.finish;
  if (m.to >= HOME_START && m.from < HOME_START) score += w.home;
  const toIdx = trackIndex(me, m.to);
  const fromIdx = m.from >= 0 ? trackIndex(me, m.from) : null;
  if (toIdx !== null && isSafeIndex(toIdx)) score += w.safe;
  // Danger à l'arrivée (on risque de perdre la progression acquise).
  if (toIdx !== null) score -= w.danger * threatAt(s, me, toIdx) * (0.5 + m.to / 50);
  // Danger qu'on fuit.
  if (fromIdx !== null) score += w.escape * threatAt(s, me, fromIdx) * (0.5 + m.from / 50);
  score += w.progress * ((m.to - Math.max(m.from, 0)) / 56);
  score += w.chase * chaseTargets(s, me, m.to, victimW);
  return score;
}

export interface BotOptions {
  personality: Personality;
  difficulty: Difficulty;
}

export function chooseMove(s: GameState, opts: BotOptions, rng: () => number = Math.random): number {
  const moves = s.legalMoves;
  if (moves.length === 0) throw new Error('aucun coup');
  if (moves.length === 1) return moves[0].pawn;
  const w = PERSONALITIES[opts.personality];
  if (opts.difficulty === 'facile' && rng() < 0.35) return moves[Math.floor(rng() * moves.length)].pawn;
  const noise = opts.difficulty === 'facile' ? 0.6 : opts.difficulty === 'normal' ? 0.2 : 0;
  let best = moves[0];
  let bestScore = -Infinity;
  for (const m of moves) {
    let sc = scoreMove(s, m, w) + (rng() - 0.5) * 2 * noise;
    if (opts.difficulty === 'difficile') sc -= 0.6 * exposureAfter(s, m);
    if (sc > bestScore) {
      bestScore = sc;
      best = m;
    }
  }
  return best.pawn;
}

/** Exposition globale de nos autres pions après le coup (niveau difficile). */
function exposureAfter(s: GameState, m: Move): number {
  let e = 0;
  s.pawns[m.color].forEach((p, i) => {
    if (i === m.pawn) return;
    const idx = trackIndex(m.color, p);
    if (idx !== null) e += threatAt(s, m.color, idx) * (p / 50);
  });
  return e;
}
