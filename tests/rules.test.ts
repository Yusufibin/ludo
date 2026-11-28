import { describe, expect, it } from 'vitest';
import {
  apply,
  BASE,
  computeMoves,
  createGame,
  currentColor,
  deserialize,
  DEFAULT_RULES,
  FINISH,
  GameConfig,
  GameState,
  mulberry32,
  rollDie,
  serialize,
  TRACK_CELLS,
  trackIndex,
  gridPosition,
  HouseRules,
} from '../src/core';
import { chooseMove } from '../src/ai/bot';

function cfg(rules: Partial<HouseRules> = {}, n = 4, pawns = 4): GameConfig {
  const colors = ['red', 'green', 'yellow', 'blue'] as const;
  return {
    players: colors.slice(0, n).map((c) => ({ color: c, name: c, kind: 'human' as const })),
    pawnsPerPlayer: pawns,
    rules: { ...DEFAULT_RULES, ...rules },
  };
}

function withPawns(s: GameState, pawns: Partial<GameState['pawns']>): GameState {
  return { ...s, pawns: { ...s.pawns, ...pawns } };
}

describe('plateau', () => {
  it('a 52 cases uniques et adjacentes', () => {
    expect(TRACK_CELLS.length).toBe(52);
    expect(new Set(TRACK_CELLS.map((c) => c.join(','))).size).toBe(52);
    for (let i = 0; i < 52; i++) {
      const [a, b] = [TRACK_CELLS[i], TRACK_CELLS[(i + 1) % 52]];
      const d = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
      // Adjacentes, ou en diagonale aux coins de la croix.
      expect(d === 1 || (d === 2 && Math.abs(a[0] - b[0]) === 1)).toBe(true);
    }
  });
  it('les départs sont symétriques', () => {
    expect(TRACK_CELLS[trackIndex('red', 0)!]).toEqual([1, 6]);
    expect(TRACK_CELLS[trackIndex('green', 0)!]).toEqual([8, 1]);
    expect(TRACK_CELLS[trackIndex('yellow', 0)!]).toEqual([13, 8]);
    expect(TRACK_CELLS[trackIndex('blue', 0)!]).toEqual([6, 13]);
  });
  it('le dernier pas du circuit mène au couloir final', () => {
    expect(TRACK_CELLS[trackIndex('red', 50)!]).toEqual([0, 7]);
    expect(gridPosition('red', 51, 0)).toEqual([1.5, 7.5]);
  });
});

describe('règles', () => {
  it('il faut un 6 pour sortir', () => {
    let s = createGame(cfg());
    let r = apply(s, { type: 'roll', value: 3 });
    expect(r.events.map((e) => e.type)).toEqual(['rolled', 'noMove', 'turn']);
    expect(currentColor(r.state)).toBe('green');
    r = apply(r.state, { type: 'roll', value: 6 });
    expect(r.state.phase).toBe('move');
    expect(r.state.legalMoves.length).toBe(4);
    r = apply(r.state, { type: 'move', pawn: 2 });
    expect(r.state.pawns.green[2]).toBe(0);
    expect(currentColor(r.state)).toBe('green'); // rejoue après un 6
  });

  it('règle maison : sortir avec un 1', () => {
    const s = createGame(cfg({ exitValues: [1, 6] }));
    const r = apply(s, { type: 'roll', value: 1 });
    expect(r.state.phase).toBe('move');
  });

  it('capture : renvoie à la base et donne un tour', () => {
    let s = createGame(cfg());
    // rouge en 3 (idx 3), vert à 1 case derrière... vert progress p tel que idx = 3 : 13+p ≡ 3 mod 52 → p = 42
    s = withPawns(s, { red: [3, BASE, BASE, BASE], green: [BASE, BASE, BASE, BASE] });
    s.turn = 0;
    // On place un pion vert sur idx 5 (p=44).
    s.pawns.green[0] = 44;
    let r = apply(s, { type: 'roll', value: 2 });
    expect(r.state.legalMoves[0].captures).toEqual([{ color: 'green', pawn: 0 }]);
    r = apply(r.state, { type: 'move', pawn: 0 });
    expect(r.state.pawns.green[0]).toBe(BASE);
    expect(r.events.some((e) => e.type === 'captured')).toBe(true);
    expect(r.events.some((e) => e.type === 'extraTurn' && e.reason === 'capture')).toBe(true);
    expect(r.state.grudges.green).toBe('red');
    expect(currentColor(r.state)).toBe('red');
  });

  it('pas de capture sur une case sûre', () => {
    let s = createGame(cfg());
    s = withPawns(s, { red: [5, BASE, BASE, BASE], green: [47, BASE, BASE, BASE] }); // vert idx 8 (étoile)
    const moves = computeMoves(s, 'red', 3);
    expect(moves[0].to).toBe(8);
    expect(moves[0].captures).toEqual([]);
  });

  it('capture obligatoire', () => {
    let s = createGame(cfg({ mandatoryCapture: true }));
    s = withPawns(s, { red: [3, 10, BASE, BASE], green: [44, BASE, BASE, BASE] });
    const moves = computeMoves(s, 'red', 2);
    expect(moves.map((m) => m.pawn)).toEqual([0]);
  });

  it('trois 6 de suite font perdre le tour', () => {
    let s = createGame(cfg());
    s = withPawns(s, { red: [10, BASE, BASE, BASE] });
    let r = apply(s, { type: 'roll', value: 6 });
    r = apply(r.state, { type: 'move', pawn: 0 });
    r = apply(r.state, { type: 'roll', value: 6 });
    r = apply(r.state, { type: 'move', pawn: 0 });
    r = apply(r.state, { type: 'roll', value: 6 });
    expect(r.events.some((e) => e.type === 'threeSixes')).toBe(true);
    expect(currentColor(r.state)).toBe('green');
    expect(r.state.pawns.red[0]).toBe(22);
  });

  it('arrivée au compte exact', () => {
    let s = createGame(cfg());
    s = withPawns(s, { red: [53, FINISH, FINISH, FINISH] });
    expect(computeMoves(s, 'red', 4)).toEqual([]);
    expect(computeMoves(s, 'red', 3)[0].to).toBe(FINISH);
    s.config.rules.exactFinish = false;
    expect(computeMoves(s, 'red', 5)[0].to).toBe(FINISH);
  });

  it('victoire et fin de partie', () => {
    let s = createGame(cfg({}, 2));
    s = withPawns(s, { red: [55, FINISH, FINISH, FINISH] });
    let r = apply(s, { type: 'roll', value: 1 });
    r = apply(r.state, { type: 'move', pawn: 0 });
    expect(r.state.phase).toBe('over');
    expect(r.state.ranking[0]).toBe('red');
    expect(() => apply(r.state, { type: 'roll', value: 1 })).toThrow();
  });

  it('jouer jusqu’au classement complet', () => {
    let s = createGame(cfg({ playToEnd: true }, 3));
    s = withPawns(s, { red: [55, FINISH, FINISH, FINISH] });
    let r = apply(s, { type: 'roll', value: 1 });
    r = apply(r.state, { type: 'move', pawn: 0 });
    expect(r.state.phase).toBe('roll');
    expect(currentColor(r.state)).toBe('green');
  });

  it('mode adresse : un pion bousculé recule d’une case', () => {
    let s = createGame(cfg({ skillMode: true }));
    s = withPawns(s, { green: [10, 0, BASE, BASE] });
    let r = apply(s, { type: 'nudge', color: 'green', pawn: 0 });
    expect(r.state.pawns.green[0]).toBe(9);
    r = apply(r.state, { type: 'nudge', color: 'green', pawn: 1 });
    expect(r.state.pawns.green[1]).toBe(0);
    expect(() => apply(createGame(cfg()), { type: 'nudge', color: 'green', pawn: 0 })).toThrow();
  });

  it('refuse les coups illégaux', () => {
    const s = createGame(cfg());
    expect(() => apply(s, { type: 'move', pawn: 0 })).toThrow();
    expect(() => apply(s, { type: 'roll', value: 7 })).toThrow();
  });

  it('l’état d’origine n’est jamais modifié', () => {
    const s = createGame(cfg());
    const before = serialize(s);
    apply(s, { type: 'roll', value: 6 });
    expect(serialize(s)).toBe(before);
  });
});

describe('sérialisation', () => {
  it('aller-retour', () => {
    let s = createGame(cfg({}, 3, 2));
    s = apply(s, { type: 'roll', value: 6 }).state;
    expect(deserialize(serialize(s))).toEqual(s);
  });
  it('rejette un état corrompu', () => {
    expect(deserialize('{')).toBeNull();
    const s = createGame(cfg());
    s.pawns.red[0] = 99;
    expect(deserialize(serialize(s))).toBeNull();
  });
});

describe('parties complètes entre bots', () => {
  it('se terminent toujours, toutes personnalités', () => {
    const pers = ['prudent', 'agressif', 'rancunier', 'opportuniste'] as const;
    for (let seed = 1; seed <= 40; seed++) {
      const rng = mulberry32(seed);
      const c = cfg({ playToEnd: seed % 2 === 0, exitValues: seed % 3 === 0 ? [1, 6] : [6] }, 2 + (seed % 3), seed % 4 === 0 ? 2 : 4);
      c.players.forEach((p, i) => {
        p.kind = 'bot';
        p.bot = { personality: pers[(i + seed) % 4], difficulty: (['facile', 'normal', 'difficile'] as const)[seed % 3] };
      });
      let s = createGame(c);
      let guard = 0;
      while (s.phase !== 'over' && guard++ < 20000) {
        if (s.phase === 'roll') s = apply(s, { type: 'roll', value: rollDie(rng) }).state;
        else {
          const p = s.config.players[s.turn];
          s = apply(s, { type: 'move', pawn: chooseMove(s, p.bot!, rng) }).state;
        }
      }
      expect(s.phase).toBe('over');
      expect(new Set(s.ranking).size).toBe(c.players.length);
    }
  });
});
