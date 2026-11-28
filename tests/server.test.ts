import { beforeAll, describe, expect, it } from 'vitest';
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
    room.leave(a as never);
    room.leave(b as never);
    expect(closed).toBe(true);
  }, 60000);
});
