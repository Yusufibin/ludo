import { isSafeIndex, trackIndex } from './board';
import {
  Action,
  BASE,
  Color,
  COLORS,
  FINISH,
  GameConfig,
  GameEvent,
  GameState,
  HouseRules,
  Move,
  Progress,
  RuleError,
} from './types';

export const DEFAULT_RULES: HouseRules = {
  exitValues: [6],
  threeSixesLoseTurn: true,
  mandatoryCapture: false,
  extraTurnOnCapture: true,
  extraTurnOnSix: true,
  exactFinish: true,
  skillMode: false,
  playToEnd: false,
};

export interface Result {
  state: GameState;
  events: GameEvent[];
}

export function createGame(config: GameConfig): GameState {
  if (config.players.length < 2 || config.players.length > 4) throw new RuleError('2 à 4 joueurs');
  const seen = new Set<Color>();
  for (const p of config.players) {
    if (seen.has(p.color)) throw new RuleError('couleur en double');
    seen.add(p.color);
  }
  if (config.pawnsPerPlayer < 1 || config.pawnsPerPlayer > 4) throw new RuleError('1 à 4 pions');
  const players = [...config.players].sort((a, b) => COLORS.indexOf(a.color) - COLORS.indexOf(b.color));
  const cfg: GameConfig = { ...config, players, rules: { ...DEFAULT_RULES, ...config.rules } };
  const pawns = {} as GameState['pawns'];
  const stats = {} as GameState['stats'];
  for (const c of COLORS) {
    pawns[c] = seen.has(c) ? Array(cfg.pawnsPerPlayer).fill(BASE) : [];
    stats[c] = { captures: 0, captured: 0, sixes: 0, rolls: 0 };
  }
  return {
    version: 1,
    config: cfg,
    pawns,
    turn: 0,
    phase: 'roll',
    dice: null,
    sixStreak: 0,
    legalMoves: [],
    ranking: [],
    grudges: {},
    moveCount: 0,
    stats,
  };
}

export function currentColor(s: GameState): Color {
  return s.config.players[s.turn].color;
}

export function currentPlayer(s: GameState) {
  return s.config.players[s.turn];
}

/** Pions adverses présents sur la case absolue `idx`. */
export function opponentsAt(s: GameState, color: Color, idx: number): { color: Color; pawn: number }[] {
  const out: { color: Color; pawn: number }[] = [];
  for (const p of s.config.players) {
    if (p.color === color) continue;
    s.pawns[p.color].forEach((prog, i) => {
      if (trackIndex(p.color, prog) === idx) out.push({ color: p.color, pawn: i });
    });
  }
  return out;
}

export function computeMoves(s: GameState, color: Color, dice: number): Move[] {
  const r = s.config.rules;
  const moves: Move[] = [];
  s.pawns[color].forEach((from, pawn) => {
    let to: Progress;
    if (from === BASE) {
      if (!r.exitValues.includes(dice)) return;
      to = 0;
    } else if (from >= FINISH) {
      return;
    } else {
      to = from + dice;
      if (to > FINISH) {
        if (r.exactFinish) return;
        to = FINISH;
      }
    }
    let captures: Move['captures'] = [];
    const idx = trackIndex(color, to);
    if (idx !== null && !isSafeIndex(idx)) captures = opponentsAt(s, color, idx);
    moves.push({ color, pawn, from, to, captures });
  });
  if (r.mandatoryCapture && moves.some((m) => m.captures.length > 0)) {
    return moves.filter((m) => m.captures.length > 0);
  }
  return moves;
}

export function pathOf(m: Move): Progress[] {
  if (m.from === BASE) return [0];
  const p: Progress[] = [];
  for (let i = m.from + 1; i <= m.to; i++) p.push(i);
  return p;
}

function clone(s: GameState): GameState {
  return JSON.parse(JSON.stringify(s));
}

function isDone(s: GameState, c: Color) {
  return s.ranking.includes(c);
}

function nextPlayer(s: GameState, events: GameEvent[]) {
  s.sixStreak = 0;
  s.dice = null;
  s.legalMoves = [];
  s.phase = 'roll';
  const n = s.config.players.length;
  for (let k = 1; k <= n; k++) {
    const t = (s.turn + k) % n;
    if (!isDone(s, s.config.players[t].color)) {
      s.turn = t;
      events.push({ type: 'turn', color: currentColor(s) });
      return;
    }
  }
}

function checkGameOver(s: GameState, events: GameEvent[]): boolean {
  const remaining = s.config.players.filter((p) => !isDone(s, p.color));
  const over = s.config.rules.playToEnd ? remaining.length <= 1 : s.ranking.length >= 1;
  if (over) {
    // Classement des restants par progression totale.
    const rest = remaining
      .map((p) => ({ c: p.color, score: s.pawns[p.color].reduce((a, b) => a + Math.max(b, 0), 0) }))
      .sort((a, b) => b.score - a.score)
      .map((x) => x.c);
    s.ranking.push(...rest);
    s.phase = 'over';
    s.dice = null;
    s.legalMoves = [];
    events.push({ type: 'gameOver', ranking: [...s.ranking] });
  }
  return over;
}

export function apply(state: GameState, action: Action): Result {
  if (state.phase === 'over') throw new RuleError('partie terminée');
  const s = clone(state);
  const events: GameEvent[] = [];
  const color = currentColor(s);
  const rules = s.config.rules;

  switch (action.type) {
    case 'nudge': {
      if (!rules.skillMode) throw new RuleError('mode adresse désactivé');
      if (s.phase !== 'roll') throw new RuleError('bousculade seulement pendant le lancer');
      const arr = s.pawns[action.color];
      if (!arr || action.pawn < 0 || action.pawn >= arr.length) throw new RuleError('pion inconnu');
      const from = arr[action.pawn];
      if (from <= 0 || from >= FINISH) return { state: s, events };
      arr[action.pawn] = from - 1;
      events.push({ type: 'nudged', color: action.color, pawn: action.pawn, from, to: from - 1 });
      return { state: s, events };
    }

    case 'roll': {
      if (s.phase !== 'roll') throw new RuleError('pas le moment de lancer');
      const v = action.value;
      if (!Number.isInteger(v) || v < 1 || v > 6) throw new RuleError('valeur de dé invalide');
      s.stats[color].rolls++;
      events.push({ type: 'rolled', color, value: v });
      if (v === 6) {
        s.sixStreak++;
        s.stats[color].sixes++;
      } else s.sixStreak = 0;

      if (rules.threeSixesLoseTurn && s.sixStreak >= 3) {
        events.push({ type: 'threeSixes', color });
        nextPlayer(s, events);
        return { state: s, events };
      }
      const moves = computeMoves(s, color, v);
      if (moves.length === 0) {
        events.push({ type: 'noMove', color, value: v });
        if (v === 6 && rules.extraTurnOnSix) {
          s.dice = null;
          events.push({ type: 'extraTurn', color, reason: 'six' });
        } else nextPlayer(s, events);
        return { state: s, events };
      }
      s.phase = 'move';
      s.dice = v;
      s.legalMoves = moves;
      return { state: s, events };
    }

    case 'move': {
      if (s.phase !== 'move') throw new RuleError('pas de coup à jouer');
      const m = s.legalMoves.find((x) => x.pawn === action.pawn);
      if (!m) throw new RuleError('coup illégal');
      s.pawns[color][m.pawn] = m.to;
      s.moveCount++;
      events.push({ type: 'moved', move: m, path: pathOf(m) });
      for (const cap of m.captures) {
        const from = s.pawns[cap.color][cap.pawn];
        s.pawns[cap.color][cap.pawn] = BASE;
        s.grudges[cap.color] = color;
        s.stats[color].captures++;
        s.stats[cap.color].captured++;
        events.push({ type: 'captured', by: color, color: cap.color, pawn: cap.pawn, from });
      }
      let playerDone = false;
      if (m.to === FINISH) {
        events.push({ type: 'pawnFinished', color, pawn: m.pawn });
        if (s.pawns[color].every((p) => p >= FINISH)) {
          s.ranking.push(color);
          playerDone = true;
          events.push({ type: 'playerFinished', color, rank: s.ranking.length });
        }
      }
      if (checkGameOver(s, events)) return { state: s, events };
      const dice = s.dice;
      if (!playerDone && dice === 6 && rules.extraTurnOnSix) {
        s.phase = 'roll';
        s.dice = null;
        s.legalMoves = [];
        events.push({ type: 'extraTurn', color, reason: 'six' });
      } else if (!playerDone && m.captures.length > 0 && rules.extraTurnOnCapture) {
        s.phase = 'roll';
        s.dice = null;
        s.legalMoves = [];
        s.sixStreak = 0;
        events.push({ type: 'extraTurn', color, reason: 'capture' });
      } else nextPlayer(s, events);
      return { state: s, events };
    }
  }
}

/** Joue automatiquement (utile pour les tests et simulations). */
export function isHumanTurn(s: GameState) {
  return currentPlayer(s).kind === 'human';
}
