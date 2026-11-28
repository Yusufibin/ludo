import type { WebSocket } from 'ws';
import { randomUUID } from 'node:crypto';
import {
  apply,
  BOARD_TRAY,
  Color,
  createGame,
  currentColor,
  DEFAULT_RULES,
  DICE_TRAY,
  GameEvent,
  GameState,
  HouseRules,
  pawnObstacles,
  pathOf,
  randomSeed,
  Personality,
} from '../src/core';
import { chooseMove } from '../src/ai/bot';
import { sanitizeInput, simulateThrow } from '../src/physics/dice';
import type { ClientMsg, SeatInfo, ServerMsg } from '../src/net/protocol';

const SEAT_COLORS: Record<number, Color[]> = {
  2: ['blue', 'green'],
  3: ['blue', 'red', 'green'],
  4: ['blue', 'red', 'green', 'yellow'],
};
const BOT_PERSONALITIES: Personality[] = ['opportuniste', 'agressif', 'prudent', 'rancunier'];
/** Délai maximal pour jouer avant que le serveur ne joue à la place du joueur. */
const AFK_MS = 45000;

interface Seat {
  color: Color;
  name: string;
  kind: 'human' | 'bot';
  ws: WebSocket | null;
  host: boolean;
  /** Jeton secret permettant de reprendre sa place après une coupure. */
  token: string;
}

/** Délai pendant lequel un salon sans aucun joueur connecté reste ouvert (retour après coupure). */
const GRACE_MS = 120000;
/** Un joueur déconnecté pendant son tour est joué par le serveur après ce délai. */
const ABSENT_MS = 2500;

export class Room {
  seats: Seat[];
  state: GameState | null = null;
  private rules: HouseRules;
  private busyUntil = 0;
  private timer: NodeJS.Timeout | null = null;
  private afk: NodeJS.Timeout | null = null;
  private closed = false;
  private grace: NodeJS.Timeout | null = null;

  constructor(
    readonly code: string,
    readonly size: number,
    readonly pawns: number,
    rules: Partial<HouseRules>,
    readonly isPublic: boolean,
    private onClose: () => void,
  ) {
    this.rules = sanitizeRules(rules);
    this.seats = SEAT_COLORS[size].map((c, i) => ({ color: c, name: 'Bot ' + (i + 1), kind: 'bot', ws: null, host: false, token: '' }));
  }

  canJoin() {
    return !this.state && this.seats.some((s) => !s.ws);
  }

  join(ws: WebSocket, name: string): boolean {
    if (!this.canJoin()) return false;
    const seat = this.seats.find((s) => !s.ws)!;
    seat.ws = ws;
    seat.kind = 'human';
    seat.name = name;
    seat.token = randomUUID();
    seat.host = !this.seats.some((s) => s.host);
    this.cancelGrace();
    this.broadcastRoom();
    return true;
  }

  /** Reprise de sa place après une coupure (même jeton). */
  rejoin(ws: WebSocket, token: string): boolean {
    if (this.closed || !token) return false;
    const seat = this.seats.find((s) => s.token === token && s.kind === 'human' && !s.ws);
    if (!seat) return false;
    seat.ws = ws;
    this.cancelGrace();
    if (!this.state) {
      this.broadcastRoom();
      return true;
    }
    this.broadcast({ t: 'seat', color: seat.color, kind: 'human', connected: true, name: seat.name });
    this.send(ws, { t: 'resume', code: this.code, seats: this.seatInfo(), you: seat.color, max: this.size, token: seat.token, state: this.state });
    // Si c'était son tour, on lui laisse à nouveau le temps de jouer.
    if (this.state.phase !== 'over' && currentColor(this.state) === seat.color) this.schedule(Math.max(0, this.busyUntil - Date.now()));
    return true;
  }

  /**
   * Départ d'un joueur. `permanent` : il a quitté volontairement (un bot prend sa place) ;
   * sinon c'est une coupure : sa place lui est gardée et le serveur joue pour lui en attendant.
   */
  leave(ws: WebSocket, permanent = false) {
    const seat = this.seats.find((s) => s.ws === ws);
    if (!seat) return;
    seat.ws = null;
    if (!this.state) {
      if (permanent) {
        seat.kind = 'bot';
        seat.name = 'Place libre';
        seat.token = '';
      }
      if (seat.host) {
        seat.host = false;
        const next = this.seats.find((s) => s.ws);
        if (next) next.host = true;
      }
      this.broadcastRoom();
    } else {
      if (permanent) {
        seat.kind = 'bot';
        seat.token = '';
      }
      this.broadcast({ t: 'seat', color: seat.color, kind: seat.kind, connected: false, name: seat.name + (permanent ? ' (bot)' : '') });
      if (currentColor(this.state) === seat.color) this.schedule(Math.max(0, this.busyUntil - Date.now()));
    }
    if (!this.seats.some((s) => s.ws)) {
      // Plus personne : on garde le salon un moment pour permettre un retour.
      const canReturn = this.seats.some((s) => s.kind === 'human' && s.token);
      if (!canReturn) this.close();
      else if (!this.grace) this.grace = setTimeout(() => this.close(), GRACE_MS);
    }
  }

  private cancelGrace() {
    if (this.grace) clearTimeout(this.grace);
    this.grace = null;
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.afk) clearTimeout(this.afk);
    this.cancelGrace();
    this.onClose();
  }

  private send(ws: WebSocket | null, m: ServerMsg) {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(m));
  }

  private broadcast(m: ServerMsg) {
    for (const s of this.seats) this.send(s.ws, m);
  }

  private seatInfo(): SeatInfo[] {
    return this.seats.map((s) => ({ color: s.color, name: s.name, kind: s.kind, connected: !!s.ws }));
  }

  private broadcastRoom() {
    for (const s of this.seats) {
      if (s.ws) this.send(s.ws, { t: 'room', code: this.code, seats: this.seatInfo(), you: s.color, host: s.host, max: this.size, token: s.token });
    }
  }

  start() {
    if (this.state || this.closed || !this.seats.some((s) => s.ws)) return;
    let b = 0;
    this.state = createGame({
      players: this.seats.map((s) => ({
        color: s.color,
        name: s.kind === 'human' ? s.name : 'Bot',
        kind: 'human',
        bot: s.kind === 'bot' ? { personality: BOT_PERSONALITIES[b++ % 4], difficulty: 'normal' } : undefined,
      })),
      pawnsPerPlayer: this.pawns,
      rules: this.rules,
    });
    for (const s of this.seats) if (s.ws) this.send(s.ws, { t: 'start', state: this.state, you: s.color });
    this.busyUntil = Date.now() + 1200;
    this.schedule(1200);
  }

  handle(ws: WebSocket, m: ClientMsg) {
    const seat = this.seats.find((s) => s.ws === ws);
    if (!seat) return;
    if (m.t === 'start') {
      if (seat.host) this.start();
      return;
    }
    if (m.t === 'leave') {
      this.leave(ws, true);
      return;
    }
    const s = this.state;
    if (!s || s.phase === 'over' || currentColor(s) !== seat.color) return this.send(ws, { t: 'error', msg: 'Ce n’est pas votre tour.' });
    if (m.t === 'throw' && s.phase === 'roll') this.doThrow(Number(m.dirX), Number(m.dirZ), Number(m.power));
    else if (m.t === 'move' && s.phase === 'move' && s.legalMoves.some((x) => x.pawn === m.pawn)) this.doMove(m.pawn);
    else this.send(ws, { t: 'error', msg: 'Action refusée.' });
  }

  private doThrow(dirX: number, dirZ: number, power: number) {
    const s = this.state!;
    const skill = s.config.rules.skillMode;
    const input = sanitizeInput({ seed: randomSeed(), dirX, dirZ, power });
    const res = simulateThrow(input, skill ? BOARD_TRAY : DICE_TRAY, skill ? pawnObstacles(s) : []);
    let st = s;
    const events: GameEvent[] = [];
    for (const id of res.displaced) {
      const [c, i] = id.split(':');
      const r = apply(st, { type: 'nudge', color: c as Color, pawn: +i });
      st = r.state;
      events.push(...r.events);
    }
    const r = apply(st, { type: 'roll', value: res.value });
    events.push(...r.events);
    this.state = r.state;
    this.broadcast({ t: 'thrown', input, value: res.value, displaced: res.displaced, events, state: r.state });
    const ms = (res.frameCount / 60) * 1000 + (skill ? 1200 : 0) + 900;
    this.busyUntil = Date.now() + ms;
    this.schedule(ms);
  }

  private doMove(pawn: number) {
    const s = this.state!;
    const m = s.legalMoves.find((x) => x.pawn === pawn)!;
    const r = apply(s, { type: 'move', pawn });
    this.state = r.state;
    this.broadcast({ t: 'moved', pawn, events: r.events, state: r.state });
    const ms = 500 + pathOf(m).length * 190 + m.captures.length * 2200 + 500;
    this.busyUntil = Date.now() + ms;
    this.schedule(ms);
    if (r.state.phase === 'over') setTimeout(() => this.close(), 120000);
  }

  /** Planifie le prochain tour : bot, ou délai d'inactivité pour un humain. */
  private schedule(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    if (this.afk) clearTimeout(this.afk);
    this.timer = setTimeout(() => this.tick(), ms);
  }

  private tick() {
    const s = this.state;
    if (!s || s.phase === 'over' || this.closed) return;
    if (Date.now() < this.busyUntil) return this.schedule(this.busyUntil - Date.now());
    const seat = this.seats.find((x) => x.color === currentColor(s))!;
    if (seat.kind === 'bot') {
      setTimeout(() => this.autoPlay(), 400);
    } else if (!seat.ws) {
      // Joueur momentanément déconnecté : le serveur joue à sa place en attendant son retour.
      this.afk = setTimeout(() => this.autoPlay(), ABSENT_MS);
    } else {
      this.afk = setTimeout(() => this.autoPlay(), AFK_MS);
    }
  }

  private autoPlay() {
    const s = this.state;
    if (!s || s.phase === 'over' || this.closed) return;
    if (s.phase === 'roll') {
      const a = (Math.random() - 0.5) * 0.7;
      this.doThrow(Math.sin(a), -Math.cos(a), 0.4 + Math.random() * 0.5);
    } else {
      const p = s.config.players[s.turn];
      this.doMove(chooseMove(s, p.bot ?? { personality: 'opportuniste', difficulty: 'normal' }));
    }
  }
}

function sanitizeRules(r: Partial<HouseRules>): HouseRules {
  const out = { ...DEFAULT_RULES };
  for (const k of Object.keys(DEFAULT_RULES) as (keyof HouseRules)[]) {
    if (k === 'exitValues') {
      if (Array.isArray(r.exitValues) && r.exitValues.includes(1)) out.exitValues = [1, 6];
    } else if (typeof r[k] === 'boolean') (out as Record<string, unknown>)[k] = r[k];
  }
  return out;
}
