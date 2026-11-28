import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Room } from '../server/room';
import { initPhysics, simulateThrow } from '../src/physics/dice';
import { DICE_TRAY } from '../src/core';
import type { ServerMsg } from '../src/net/protocol';

class FakeWs {
  OPEN = 1;
  readyState = 1;
  inbox: ServerMsg[] = [];
  send(s: string) {
    this.inbox.push(JSON.parse(s));
  }
}

beforeAll(async () => {
  await initPhysics();
});

describe('salon en ligne', () => {
  it('garde la place d’un joueur coupé et la lui rend avec son jeton', async () => {
    vi.useFakeTimers();
    let closed = false;
    const room = new Room('FGHJK', 2, 2, {}, false, () => (closed = true));
    const a = new FakeWs();
    const b = new FakeWs();
    room.join(a as never, 'Alice');
    room.join(b as never, 'Bob');
    const tokenB = (b.inbox.filter((m) => m.t === 'room').pop() as Extract<ServerMsg, { t: 'room' }>).token;
    expect(tokenB).toBeTruthy();
    room.handle(a as never, { t: 'start' });
    const colorB = room.seats.find((s) => s.ws === (b as never))!.color;

    // Coupure de Bob : sa place reste humaine, marquée déconnectée.
    room.leave(b as never);
    expect(a.inbox.some((m) => m.t === 'seat' && m.color === colorB && !m.connected && m.kind === 'human')).toBe(true);
    // Un mauvais jeton est refusé.
    expect(room.rejoin(new FakeWs() as never, 'faux')).toBe(false);

    // Pendant l'absence, le serveur joue pour Bob : la partie avance.
    const before = room.state!.moveCount + room.state!.stats[colorB].rolls;
    await vi.advanceTimersByTimeAsync(60000);
    expect(room.state!.moveCount + room.state!.stats[colorB].rolls).toBeGreaterThan(before);

    // Retour de Bob avec son jeton : il reçoit l'état complet.
    const b2 = new FakeWs();
    expect(room.rejoin(b2 as never, tokenB)).toBe(true);
    const resume = b2.inbox.find((m) => m.t === 'resume') as Extract<ServerMsg, { t: 'resume' }>;
    expect(resume.you).toBe(colorB);
    expect(resume.state.moveCount).toBe(room.state!.moveCount);

    // Départ volontaire : place cédée à un bot, jeton invalidé.
    room.handle(b2 as never, { t: 'leave' });
    expect(room.seats.find((s) => s.color === colorB)!.kind).toBe('bot');
    expect(room.rejoin(new FakeWs() as never, tokenB)).toBe(false);

    // Plus aucun joueur : le salon se ferme (plus personne ne peut revenir).
    room.leave(a as never, true);
    expect(closed).toBe(true);
    vi.useRealTimers();
  }, 60000);

  it('garde un salon vide un moment pour permettre un retour', () => {
    vi.useFakeTimers();
    let closed = false;
    const room = new Room('LMNPQ', 2, 2, {}, false, () => (closed = true));
    const a = new FakeWs();
    room.join(a as never, 'Alice');
    room.handle(a as never, { t: 'start' });
    room.leave(a as never);
    expect(closed).toBe(false);
    vi.advanceTimersByTime(121000);
    expect(closed).toBe(true);
    vi.useRealTimers();
  });

  it('joue une partie complète entre deux clients, lancers rejouables à l’identique', () => {
    let closed = false;
    const room = new Room('ABCDE', 2, 2, {}, false, () => (closed = true));
    const a = new FakeWs();
    const b = new FakeWs();
    expect(room.join(a as never, 'Alice')).toBe(true);
    expect(room.join(b as never, 'Bob')).toBe(true);
    expect(room.join(new FakeWs() as never, 'Eve')).toBe(false);
    room.handle(b as never, { t: 'start' }); // pas l'hôte : ignoré
    expect(room.state).toBeNull();
    room.handle(a as never, { t: 'start' });
    expect(a.inbox.some((m) => m.t === 'start')).toBe(true);
    const wsOf = (c: string) => (room.seats.find((s) => s.color === c)!.ws as unknown as FakeWs);

    let guard = 0;
    let replays = 0;
    while (room.state!.phase !== 'over' && guard++ < 3000) {
      const s = room.state!;
      const ws = wsOf(s.config.players[s.turn].color);
      if (s.phase === 'roll') room.handle(ws as never, { t: 'throw', dirX: 0.1, dirZ: -1, power: 0.6 });
      else room.handle(ws as never, { t: 'move', pawn: s.legalMoves[0].pawn });
      const last = a.inbox[a.inbox.length - 1];
      if (last.t === 'thrown' && replays < 15) {
        replays++;
        expect(simulateThrow(last.input, DICE_TRAY).value).toBe(last.value);
      }
    }
    expect(room.state!.phase).toBe('over');
    // Hors tour : refusé.
    const errBefore = b.inbox.filter((m) => m.t === 'error').length;
    room.handle(b as never, { t: 'throw', dirX: 0, dirZ: -1, power: 1 });
    expect(b.inbox.filter((m) => m.t === 'error').length).toBe(errBefore + 1);
    room.handle(a as never, { t: 'leave' });
    room.handle(b as never, { t: 'leave' });
    expect(closed).toBe(true);
  }, 60000);
});
