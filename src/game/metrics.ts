/**
 * Mesures de succès, enregistrées localement (aucun envoi réseau) :
 * images/s médianes, délai du premier lancer, sessions plantées, reprises, durée des parties.
 */
import { storage } from '../platform/device';

interface Metrics {
  sessions: number;
  crashedSessions: number;
  fpsSamples: number[];
  firstRollMs: number[];
  savedGames: number;
  resumedGames: number;
  durations: { quick: number[]; normal: number[] };
}

const EMPTY: Metrics = { sessions: 0, crashedSessions: 0, fpsSamples: [], firstRollMs: [], savedGames: 0, resumedGames: 0, durations: { quick: [], normal: [] } };
const t0 = performance.now();
let m: Metrics = { ...EMPTY, ...storage.get<Metrics>('metrics', EMPTY) };
let crashed = false;
let firstRollDone = false;

function save() {
  storage.set('metrics', m);
}

function push(arr: number[], v: number, max = 50) {
  arr.push(Math.round(v * 10) / 10);
  if (arr.length > max) arr.shift();
}

export const metrics = {
  startSession() {
    // Une session marquée « en cours » qui n'a pas été close proprement est comptée comme plantée.
    if (storage.get('sessionOpen', false)) m.crashedSessions++;
    m.sessions++;
    storage.set('sessionOpen', true);
    save();
    window.addEventListener('pagehide', () => {
      if (!crashed) storage.set('sessionOpen', false);
    });
    window.addEventListener('error', () => {
      if (!crashed) {
        crashed = true;
        m.crashedSessions++;
        save();
      }
    });
  },
  firstRoll() {
    if (firstRollDone) return;
    firstRollDone = true;
    push(m.firstRollMs, performance.now() - t0);
    save();
  },
  fps(v: number) {
    push(m.fpsSamples, v);
    save();
  },
  gameSaved() {
    m.savedGames++;
    save();
  },
  gameResumed() {
    m.resumedGames++;
    save();
  },
  gameDuration(quick: boolean, ms: number) {
    push(quick ? m.durations.quick : m.durations.normal, ms / 60000);
    save();
  },
  summary() {
    const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : null);
    return {
      medianFps: med(m.fpsSamples),
      medianFirstRollS: med(m.firstRollMs) !== null ? med(m.firstRollMs)! / 1000 : null,
      crashRate: m.sessions ? m.crashedSessions / m.sessions : 0,
      resumeRate: m.savedGames ? m.resumedGames / m.savedGames : null,
      medianNormalMin: med(m.durations.normal),
      medianQuickMin: med(m.durations.quick),
      sessions: m.sessions,
    };
  },
};
