/**
 * Contrôleur de partie : relie le moteur de règles (pur), la physique, le rendu, le son,
 * les bots et le réseau. Le rendu écoute les événements de la partie et les met en scène.
 */
import {
  apply,
  BOARD_TRAY,
  Color,
  createGame,
  currentColor,
  currentPlayer,
  DICE_TRAY,
  deserialize,
  GameConfig,
  GameEvent,
  GameState,
  Move,
  pawnObstacles,
  randomSeed,
  serialize,
  Action,
} from '../core';
import { chooseMove } from '../ai/bot';
import type { ThrowInput, ThrowResult } from '../physics/dice';
import { forceThrowValue } from '../physics/faces';
import type { Stage } from '../render/stage';
import type { AudioEngine } from '../audio/audio';
import { haptics, keepScreenOn, storage } from '../platform/device';
import { swipePower, SwipeInfo } from '../input/gestures';
import { metrics } from './metrics';
import type { Settings } from './settings';
import { NetClient } from '../net/client';
import type { SeatInfo, ServerMsg } from '../net/protocol';

export type Mode = 'solo' | 'local' | 'online';

export const COLOR_LABEL: Record<Color, string> = { red: 'Rouge', green: 'Vert', yellow: 'Jaune', blue: 'Bleu' };

export interface UIState {
  state: GameState | null;
  mode: Mode;
  busy: boolean;
  canRoll: boolean;
  awaitingMove: boolean;
  message: string;
  lastRoll: number | null;
  cinematic: boolean;
  over: boolean;
  online: { code: string; seats: SeatInfo[]; you: Color | null; host: boolean; max: number; started: boolean } | null;
  hasBestMoment: boolean;
  error: string | null;
}

interface BestMoment {
  before: GameState;
  pawn: number;
  score: number;
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class Game {
  state: GameState | null = null;
  mode: Mode = 'solo';
  private busy = false;
  private listeners = new Set<(u: UIState) => void>();
  private message = '';
  private lastRoll: number | null = null;
  private best: BestMoment | null = null;
  private startedAt = 0;
  private autoTimer = 0;
  private token = 0;
  private net: NetClient | null = null;
  private online: UIState['online'] = null;
  private error: string | null = null;
  private cinematicPlaying = false;
  private paused = false;
  private resumeWaiters: (() => void)[] = [];
  /** Rapier (WASM) est chargé à la demande, après le premier écran. */
  private physicsReady = import('../physics/dice').then(async (m) => {
    await m.initPhysics();
    return m;
  });

  constructor(
    readonly stage: Stage,
    readonly audio: AudioEngine,
    public settings: Settings,
  ) {
    stage.fx = {
      pawnHop: () => {},
      pawnLand: (s) => {
        audio.play(s > 0.5 ? 'pawn-land' : 'pawn-tap', 0.25 + s * 0.6);
        if (s > 0.7) haptics.impact(0.3);
      },
      pawnSlide: () => audio.play('pawn-slide', 0.6),
      capture: () => {
        audio.play('capture', 0.9);
        haptics.capture();
      },
      finish: () => audio.play('finish', 0.7),
      diceImpact: (im) => {
        audio.diceImpact(im);
        if (im.speed > 40) haptics.impact(Math.min(1, im.speed / 120));
      },
      diceShake: () => audio.play('shake', 0.4),
    };
  }

  // ------------------------------------------------------------ abonnement UI

  subscribe(fn: (u: UIState) => void) {
    this.listeners.add(fn);
    fn(this.ui());
    return () => this.listeners.delete(fn);
  }

  /** Vue « à plat » : seulement en passe-et-joue, si le réglage est activé. */
  syncFlat() {
    this.stage.setOptions({ flatMode: !!this.state && this.mode === 'local' && this.settings.flatMode });
  }

  /** Pause (menu, réglages, application en arrière-plan). Sans effet sur le serveur en ligne. */
  setPaused(p: boolean) {
    if (this.paused === p) return;
    this.paused = p;
    this.stage.animator.paused = p;
    if (p) this.audio.suspend();
    else {
      this.audio.resume();
      const w = this.resumeWaiters;
      this.resumeWaiters = [];
      w.forEach((f) => f());
    }
  }

  get isPaused() {
    return this.paused;
  }

  private whenRunning(): Promise<void> {
    // En ligne, la partie continue côté serveur : la pause ne bloque que l'affichage.
    if (!this.paused || this.mode === 'online') return Promise.resolve();
    return new Promise((r) => this.resumeWaiters.push(r));
  }

  ui(): UIState {
    const s = this.state;
    const human = !!s && s.phase !== 'over' && this.isLocalHuman(currentColor(s));
    return {
      state: s,
      mode: this.mode,
      busy: this.busy,
      canRoll: !!s && !this.busy && human && s.phase === 'roll',
      awaitingMove: !!s && !this.busy && human && s.phase === 'move',
      message: this.message,
      lastRoll: this.lastRoll,
      cinematic: this.cinematicPlaying,
      over: s?.phase === 'over',
      online: this.online,
      hasBestMoment: !!this.best,
      error: this.error,
    };
  }

  private emit() {
    const u = this.ui();
    for (const l of this.listeners) l(u);
  }

  private say(msg: string) {
    this.message = msg;
    this.emit();
  }

  isLocalHuman(c: Color): boolean {
    if (!this.state) return false;
    if (this.mode === 'online') return this.online?.you === c;
    return this.state.config.players.find((p) => p.color === c)?.kind === 'human';
  }

  // ------------------------------------------------------------ démarrage

  start(config: GameConfig, mode: Mode) {
    this.stop();
    this.mode = mode;
    this.state = createGame(config);
    this.syncFlat();
    this.best = null;
    this.startedAt = Date.now();
    this.lastRoll = null;
    this.stage.syncPawns(this.state);
    this.stage.clearHighlight();
    const humans = this.state.config.players.filter((p) => p.kind === 'human');
    void this.stage.faceColor(humans[0]?.color ?? null, false);
    this.save();
    void keepScreenOn(true);
    this.say(`${COLOR_LABEL[currentColor(this.state)]} commence.`);
    void this.advance();
  }

  hasSave(): boolean {
    return !!this.loadSave();
  }

  private loadSave(): { state: GameState; mode: Mode; startedAt: number } | null {
    const raw = storage.raw('save');
    if (!raw) return null;
    try {
      const o = JSON.parse(raw) as { state: string; mode: Mode; startedAt: number };
      const st = deserialize(o.state);
      return st ? { state: st, mode: o.mode, startedAt: o.startedAt } : null;
    } catch {
      return null;
    }
  }

  resume(): boolean {
    const sv = this.loadSave();
    if (!sv) return false;
    this.stop();
    this.mode = sv.mode;
    this.state = sv.state;
    this.startedAt = sv.startedAt;
    this.syncFlat();
    this.stage.syncPawns(this.state);
    const humans = this.state.config.players.filter((p) => p.kind === 'human');
    const cur = currentPlayer(this.state);
    void this.stage.faceColor(this.mode === 'local' && cur.kind === 'human' ? cur.color : (humans[0]?.color ?? null), false);
    metrics.gameResumed();
    void keepScreenOn(true);
    this.say('Partie reprise.');
    void this.advance();
    return true;
  }

  /** Sauvegarde locale à chaque coup. */
  private save() {
    if (!this.state || this.mode === 'online') return;
    if (this.state.phase === 'over') {
      storage.remove('save');
      return;
    }
    const first = !storage.raw('save');
    storage.setRaw('save', JSON.stringify({ state: serialize(this.state), mode: this.mode, startedAt: this.startedAt }));
    if (first) metrics.gameSaved();
  }

  stop() {
    this.setPaused(false);
    this.token++;
    clearTimeout(this.autoTimer);
    this.busy = false;
    this.net?.close();
    this.net = null;
    this.online = null;
    this.stage.clearHighlight();
    void keepScreenOn(false);
  }

  quit() {
    if (this.mode === 'online') {
      // Départ volontaire : le serveur donne la place à un bot.
      this.net?.send({ t: 'leave' });
      storage.remove('online');
    }
    this.stop();
    this.state = null;
    this.syncFlat();
    this.emit();
  }

  // ------------------------------------------------------------ boucle de tour

  private async advance() {
    const s = this.state;
    if (!s) return;
    const tok = this.token;
    this.emit();
    if (s.phase === 'over') return this.finishGame();
    const p = currentPlayer(s);
    if (this.mode === 'online') {
      if (s.phase === 'move' && this.isLocalHuman(p.color)) this.offerMoves();
      return;
    }
    if (p.kind === 'bot') {
      await delay(s.phase === 'roll' ? 550 : 450);
      await this.whenRunning();
      if (tok !== this.token) return;
      if (s.phase === 'roll') await this.throwDice(this.botThrowInput(), false);
      else await this.doMove(chooseMove(s, p.bot!));
      return;
    }
    // Humain : en passe-et-joue, le plateau pivote vers le joueur actif.
    const humans = s.config.players.filter((x) => x.kind === 'human').length;
    if (humans > 1 && this.mode === 'local') await this.stage.faceColor(p.color);
    if (s.phase === 'move') this.offerMoves();
    else if (humans > 1) this.say(`À ${p.name} (${COLOR_LABEL[p.color]}) de lancer.`);
    else this.say('Glissez vers le plateau pour lancer le dé.');
  }

  private offerMoves() {
    const s = this.state!;
    this.stage.highlight(s, s.legalMoves);
    const distinct = new Set(s.legalMoves.map((m) => `${m.from}>${m.to}`));
    this.emit();
    if (this.settings.autoPlaySingle && distinct.size === 1) {
      const tok = this.token;
      this.autoTimer = window.setTimeout(async () => {
        await this.whenRunning();
        if (tok === this.token && this.state?.phase === 'move' && !this.busy) void this.humanMove(s.legalMoves[0].pawn);
      }, 1000);
    }
  }

  private botThrowInput(): Omit<ThrowInput, 'seed'> {
    const a = (Math.random() - 0.5) * 0.7;
    return { dirX: Math.sin(a), dirZ: -Math.cos(a), power: 0.35 + Math.random() * 0.55 };
  }

  // ------------------------------------------------------------ actions humaines

  /** Swipe sur l'écran : direction et force du lancer. */
  humanSwipe(sw: SwipeInfo) {
    const u = this.ui();
    if (!u.canRoll) return;
    const skill = this.state!.config.rules.skillMode;
    const [dirX, dirZ] = this.stage.screenToGround(sw.dx, sw.dy, skill ? 'board' : 'world');
    haptics.throw();
    void this.sendThrow({ dirX, dirZ, power: swipePower(sw.speed) });
  }

  /** Lancer rapide (simple tap ou bouton). */
  quickRoll() {
    if (!this.ui().canRoll) return;
    haptics.throw();
    const skill = this.state!.config.rules.skillMode;
    const [dirX, dirZ] = this.stage.screenToGround((Math.random() - 0.5) * 0.4, -1, skill ? 'board' : 'world');
    void this.sendThrow({ dirX, dirZ, power: 0.55 + Math.random() * 0.2 });
  }

  humanTap(x: number, y: number): boolean {
    if (this.cinematicPlaying) {
      this.stage.skip();
      return true;
    }
    const u = this.ui();
    if (u.awaitingMove) {
      const pawn = this.stage.pick(x, y);
      if (pawn !== null) {
        void this.humanMove(pawn);
        return true;
      }
      return false;
    }
    return false;
  }

  async humanMove(pawn: number) {
    if (!this.ui().awaitingMove) return;
    clearTimeout(this.autoTimer);
    if (this.mode === 'online') {
      this.busy = true;
      this.stage.clearHighlight();
      this.emit();
      this.net?.send({ t: 'move', pawn });
      return;
    }
    await this.doMove(pawn);
  }

  private sendThrow(input: Omit<ThrowInput, 'seed'>) {
    if (this.mode === 'online') {
      this.busy = true;
      this.emit();
      this.net?.send({ t: 'throw', ...input });
      return;
    }
    return this.throwDice(input, true);
  }

  // ------------------------------------------------------------ lancer et coups

  private throwSetup(s: GameState) {
    const skill = s.config.rules.skillMode;
    return { skill, tray: skill ? BOARD_TRAY : DICE_TRAY, obstacles: skill ? pawnObstacles(s) : [] };
  }

  private async simulate(input: ThrowInput): Promise<ThrowResult> {
    const phys = await this.physicsReady;
    const { tray, obstacles } = this.throwSetup(this.state!);
    return phys.simulateThrow(input, tray, obstacles);
  }

  private async throwDice(partial: Omit<ThrowInput, 'seed'>, human: boolean) {
    const s = this.state;
    if (!s || this.busy || s.phase !== 'roll') return;
    const tok = this.token;
    this.busy = true;
    this.emit();
    if (human) metrics.firstRoll();
    const res = await this.simulate({ ...partial, seed: randomSeed() });
    if (tok !== this.token) return;
    await this.stage.playThrow(res, this.throwSetup(s).skill ? 'board' : 'world');
    if (tok !== this.token) return;
    let st = s;
    const evs: GameEvent[] = [];
    for (const id of res.displaced) {
      const [c, i] = id.split(':');
      const r = apply(st, { type: 'nudge', color: c as Color, pawn: +i });
      st = r.state;
      evs.push(...r.events);
    }
    if (this.throwSetup(s).skill) {
      if (evs.length) this.audio.play('pawn-slide', 0.6);
      await this.stage.settle(st, 0.35);
      await this.stage.parkDie();
    }
    this.state = st;
    await this.applyAction({ type: 'roll', value: res.value });
  }

  private async doMove(pawn: number) {
    if (!this.state || this.state.phase !== 'move') return;
    this.busy = true;
    clearTimeout(this.autoTimer);
    this.stage.clearHighlight();
    this.emit();
    const before = this.state;
    const m = before.legalMoves.find((x) => x.pawn === pawn);
    if (m && m.captures.length) this.recordBest(before, m);
    await this.applyAction({ type: 'move', pawn });
  }

  private recordBest(before: GameState, m: Move) {
    const score = m.captures.reduce((a, c) => a + before.pawns[c.color][c.pawn] + 10, 0);
    if (!this.best || score > this.best.score) this.best = { before, pawn: m.pawn, score };
  }

  private async applyAction(a: Action) {
    const tok = this.token;
    const r = apply(this.state!, a);
    await this.present(r.events, r.state);
    if (tok !== this.token) return;
    this.state = r.state;
    this.busy = false;
    this.save();
    void this.advance();
  }

  /** Affiche et anime les événements, puis adopte le nouvel état. */
  private async present(events: GameEvent[], after: GameState) {
    for (const e of events) {
      if (e.type === 'rolled') {
        this.lastRoll = e.value;
        this.say(`${COLOR_LABEL[e.color]} fait ${e.value}.`);
      } else if (e.type === 'noMove') this.say(`${COLOR_LABEL[e.color]} : ${e.value}, aucun coup possible.`);
      else if (e.type === 'threeSixes') this.say(`Trois 6 de suite : ${COLOR_LABEL[e.color]} perd son tour !`);
      else if (e.type === 'captured') this.say(`${COLOR_LABEL[e.by]} capture ${COLOR_LABEL[e.color]} !`);
      else if (e.type === 'playerFinished') this.say(`${COLOR_LABEL[e.color]} a ramené tous ses pions !`);
      else if (e.type === 'extraTurn') this.message += e.reason === 'six' ? ' Rejoue !' : ' Rejoue après la capture !';
    }
    this.emit();
    const hasMove = events.some((e) => e.type === 'moved');
    const hasCapture = events.some((e) => e.type === 'captured');
    if (hasMove) {
      this.cinematicPlaying = hasCapture && this.settings.cinematic;
      this.emit();
      await this.stage.animateEvents(events, after);
      this.cinematicPlaying = false;
    } else if (events.some((e) => e.type === 'noMove' || e.type === 'threeSixes')) {
      // Attente sur l'horloge des animations : figée pendant la pause.
      await this.stage.animator.wait(0.7);
    }
    const turn = events.find((e) => e.type === 'turn');
    if (turn && this.mode === 'local' && after.config.players.find((p) => p.color === turn.color)?.kind === 'human') {
      const humans = after.config.players.filter((p) => p.kind === 'human').length;
      if (humans > 1) await this.stage.faceColor(turn.color);
    }
  }

  private finishGame() {
    const s = this.state!;
    storage.remove('save');
    void keepScreenOn(false);
    metrics.gameDuration(s.config.pawnsPerPlayer <= 2, Date.now() - this.startedAt);
    this.say(`${COLOR_LABEL[s.ranking[0]]} gagne la partie !`);
    this.audio.play('finish', 1);
  }

  // ------------------------------------------------------------ replay

  /**
   * Rejoue la plus belle capture avec la caméra cinématique.
   * Si `record`, enregistre une courte vidéo partageable (MediaRecorder).
   */
  async replayBest(record: boolean): Promise<Blob | null> {
    if (!this.best || !this.state) return null;
    const final = this.state;
    const { before, pawn } = this.best;
    const canvas = this.stage.canvas;
    let recorder: MediaRecorder | null = null;
    const chunks: Blob[] = [];
    if (record && 'captureStream' in canvas && typeof MediaRecorder !== 'undefined') {
      const stream = canvas.captureStream(30);
      const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
      recorder = new MediaRecorder(stream, type ? { mimeType: type, videoBitsPerSecond: 4_000_000 } : undefined);
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.start();
    }
    this.busy = true;
    this.emit();
    const prevCine = this.stage.options.cinematic;
    this.stage.setOptions({ cinematic: true });
    this.stage.syncPawns(before);
    await delay(400);
    const r = apply(before, { type: 'move', pawn });
    this.cinematicPlaying = true;
    this.emit();
    await this.stage.animateEvents(r.events, r.state);
    this.cinematicPlaying = false;
    await delay(600);
    this.stage.setOptions({ cinematic: prevCine });
    let blob: Blob | null = null;
    if (recorder) {
      const done = new Promise<void>((res) => (recorder!.onstop = () => res()));
      recorder.stop();
      await done;
      blob = new Blob(chunks, { type: recorder.mimeType || 'video/webm' });
    }
    this.stage.syncPawns(final);
    this.busy = false;
    this.emit();
    return blob;
  }

  // ------------------------------------------------------------ en ligne

  /** Partie en ligne interrompue (fermeture de la page, coupure) qu'on peut reprendre. */
  onlineSession(): { code: string; token: string } | null {
    const s = storage.get<{ code: string; token: string; at: number } | null>('online', null);
    if (!s || !s.token || Date.now() - s.at > 30 * 60 * 1000) return null;
    return { code: s.code, token: s.token };
  }

  private rememberOnline(code: string, token: string) {
    if (token) storage.set('online', { code, token, at: Date.now() });
  }

  private async openNet(): Promise<NetClient | null> {
    const net = new NetClient();
    this.net = net;
    net.onMessage = (m) => this.onServer(m, net);
    net.onClose = () => {
      if (this.net === net) void this.reconnect();
    };
    try {
      await net.connect();
      return net;
    } catch (e) {
      if (this.net === net) this.net = null;
      this.error = (e as Error).message;
      this.emit();
      return null;
    }
  }

  async connectOnline(
    action:
      | { kind: 'create'; seats: number; pawns: number; rules: GameConfig['rules'] }
      | { kind: 'join'; code: string }
      | { kind: 'quick'; seats: number }
      | { kind: 'rejoin'; code: string; token: string },
  ) {
    this.stop();
    this.mode = 'online';
    this.error = null;
    this.state = null;
    this.syncFlat();
    this.emit();
    const net = await this.openNet();
    if (!net) return;
    const name = this.settings.playerName || 'Joueur';
    if (action.kind === 'create') net.send({ t: 'create', name, seats: action.seats, pawnsPerPlayer: action.pawns, rules: action.rules });
    else if (action.kind === 'join') net.send({ t: 'join', name, code: action.code.toUpperCase().trim() });
    else if (action.kind === 'rejoin') net.send({ t: 'rejoin', code: action.code, token: action.token });
    else net.send({ t: 'quick', name, seats: action.seats });
  }

  /** Coupure réseau : on retente plusieurs fois de reprendre sa place. */
  private async reconnect() {
    const sess = this.onlineSession();
    const tok = this.token;
    this.net = null;
    if (!sess || this.state?.phase === 'over') {
      this.error = 'Connexion perdue.';
      this.emit();
      return;
    }
    this.say('Connexion perdue, reconnexion…');
    for (const wait of [500, 1500, 3000, 5000, 8000]) {
      await delay(wait);
      if (tok !== this.token) return; // l'utilisateur a quitté entre-temps
      const net = await this.openNet();
      if (net) {
        this.error = null;
        net.send({ t: 'rejoin', code: sess.code, token: sess.token });
        return;
      }
    }
    this.error = 'Connexion perdue. Vérifiez votre réseau puis revenez à la partie depuis l’accueil.';
    this.emit();
  }

  startOnline() {
    this.net?.send({ t: 'start' });
  }

  private async onServer(m: ServerMsg, net: NetClient) {
    // Messages d'une ancienne connexion encore en file : ignorés.
    const stale = () => this.net !== net;
    if (stale()) return;
    switch (m.t) {
      case 'error':
        this.error = m.msg;
        this.busy = false;
        if (/introuvable/.test(m.msg)) storage.remove('online');
        this.emit();
        return;
      case 'room':
        this.online = { code: m.code, seats: m.seats, you: m.you, host: m.host, max: m.max, started: this.online?.started ?? false };
        this.rememberOnline(m.code, m.token);
        this.emit();
        return;
      case 'resume':
        this.rememberOnline(m.code, m.token);
        this.online = { code: m.code, seats: m.seats, you: m.you, host: false, max: m.max, started: true };
        this.state = m.state;
        this.busy = false;
        this.error = null;
        this.stage.syncPawns(m.state);
        this.stage.clearHighlight();
        await this.stage.faceColor(m.you, false);
        void keepScreenOn(true);
        this.say('De retour dans la partie.');
        void this.advance();
        return;
      case 'seat':
        if (this.online) {
          this.online.seats = this.online.seats.map((s) => (s.color === m.color ? { ...s, kind: m.kind, connected: m.connected, name: m.name } : s));
          this.emit();
        }
        return;
      case 'start':
        this.state = m.state;
        if (this.online) this.online = { ...this.online, you: m.you, started: true };
        this.startedAt = Date.now();
        this.best = null;
        this.stage.syncPawns(m.state);
        await this.stage.faceColor(m.you, false);
        void keepScreenOn(true);
        this.say(`Partie lancée. Vous jouez ${COLOR_LABEL[m.you]}.`);
        void this.advance();
        return;
      case 'thrown': {
        const before = this.state!;
        this.busy = true;
        this.emit();
        // Même graine et même geste : la physique déterministe redonne exactement le même lancer.
        let res = await this.simulate(m.input);
        if (res.value !== m.value) {
          // Physique divergente sur cet appareil : le dé montre quand même la valeur du serveur.
          console.warn('Lancer divergent, dé réorienté sur la valeur du serveur', res.value, m.value);
          res = forceThrowValue(res, m.value);
        }
        if (stale()) return;
        await this.stage.playThrow(res, before.config.rules.skillMode ? 'board' : 'world');
        if (before.config.rules.skillMode) {
          await this.stage.settle(m.state, 0.35);
          await this.stage.parkDie();
        }
        if (stale()) return;
        await this.present(m.events, m.state);
        if (stale()) return;
        this.state = m.state;
        this.busy = false;
        void this.advance();
        return;
      }
      case 'moved': {
        const before = this.state!;
        const mv = before.legalMoves.find((x) => x.pawn === m.pawn);
        if (mv?.captures.length) this.recordBest(before, mv);
        this.busy = true;
        this.stage.clearHighlight();
        this.emit();
        await this.present(m.events, m.state);
        if (stale()) return;
        this.state = m.state;
        this.busy = false;
        void this.advance();
        if (m.state.phase === 'over') storage.remove('online');
        return;
      }
    }
  }
}
