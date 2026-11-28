import { describe, expect, it } from 'vitest';
import { apply, BASE, createGame, DEFAULT_RULES, GameConfig, mulberry32, rollDie } from '../src/core';
import { chooseMove } from '../src/ai/bot';
import type { Personality, Difficulty } from '../src/core';

function botCfg(a: Personality, b: Personality, da: Difficulty = 'difficile', db: Difficulty = 'difficile'): GameConfig {
  return {
    players: [
      { color: 'red', name: 'A', kind: 'bot', bot: { personality: a, difficulty: da } },
      { color: 'yellow', name: 'B', kind: 'bot', bot: { personality: b, difficulty: db } },
    ],
    pawnsPerPlayer: 4,
    rules: { ...DEFAULT_RULES },
  };
}

describe('bots', () => {
  it('l’agressif capture quand il peut', () => {
    let s = createGame(botCfg('agressif', 'prudent'));
    s.pawns.red = [3, 20, BASE, BASE];
    s.pawns.yellow = [31, BASE, BASE, BASE]; // idx 5
    s = apply(s, { type: 'roll', value: 2 }).state;
    expect(chooseMove(s, { personality: 'agressif', difficulty: 'difficile' })).toBe(0);
  });

  it('le prudent fuit une menace', () => {
    let s = createGame(botCfg('prudent', 'agressif'));
    // rouge pion 0 en idx 10, jaune juste derrière (idx 8 = p 34) ; pion 1 tranquille loin.
    s.pawns.red = [10, 40, BASE, BASE];
    s.pawns.yellow = [34, BASE, BASE, BASE];
    s = apply(s, { type: 'roll', value: 3 }).state; // pion 0 → 13 (case sûre)
    expect(chooseMove(s, { personality: 'prudent', difficulty: 'difficile' })).toBe(0);
  });

  it('difficile bat facile la plupart du temps', () => {
    let wins = 0;
    const N = 60;
    for (let seed = 0; seed < N; seed++) {
      const rng = mulberry32(seed + 100);
      const hardFirst = seed % 2 === 0;
      const c = botCfg('opportuniste', 'opportuniste', hardFirst ? 'difficile' : 'facile', hardFirst ? 'facile' : 'difficile');
      let s = createGame(c);
      while (s.phase !== 'over') {
        if (s.phase === 'roll') s = apply(s, { type: 'roll', value: rollDie(rng) }).state;
        else s = apply(s, { type: 'move', pawn: chooseMove(s, s.config.players[s.turn].bot!, rng) }).state;
      }
      const hardColor = hardFirst ? 'red' : 'yellow';
      if (s.ranking[0] === hardColor) wins++;
    }
    expect(wins / N).toBeGreaterThan(0.55);
  });
});
