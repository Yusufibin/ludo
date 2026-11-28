export const COLORS = ['red', 'green', 'yellow', 'blue'] as const;
export type Color = (typeof COLORS)[number];

export type Personality = 'prudent' | 'agressif' | 'rancunier' | 'opportuniste';
export type Difficulty = 'facile' | 'normal' | 'difficile';

export interface PlayerConfig {
  color: Color;
  name: string;
  kind: 'human' | 'bot' | 'remote';
  bot?: { personality: Personality; difficulty: Difficulty };
}

/** Règles maison paramétrables. */
export interface HouseRules {
  /** Valeurs de dé qui permettent de sortir un pion de la base. */
  exitValues: number[];
  /** Trois 6 de suite font perdre le tour. */
  threeSixesLoseTurn: boolean;
  /** Si une capture est possible, elle est obligatoire. */
  mandatoryCapture: boolean;
  /** Une capture donne un tour supplémentaire. */
  extraTurnOnCapture: boolean;
  /** Un 6 donne un tour supplémentaire. */
  extraTurnOnSix: boolean;
  /** Il faut le compte exact pour arriver au centre. */
  exactFinish: boolean;
  /** Mode adresse : le dé peut bousculer les pions. */
  skillMode: boolean;
  /** Continuer jusqu'au classement complet (sinon fin au premier gagnant). */
  playToEnd: boolean;
}

export interface GameConfig {
  players: PlayerConfig[];
  pawnsPerPlayer: number; // 4 normal, 2 partie rapide
  rules: HouseRules;
}

/**
 * Progression d'un pion :
 *  -1 : dans sa base
 *  0..50 : sur le circuit (0 = case de départ de sa couleur)
 *  51..55 : couloir final
 *  56 : arrivé
 */
export type Progress = number;

export const BASE = -1;
export const TRACK_LEN = 52;
export const LAST_TRACK = 50;
export const HOME_START = 51;
export const FINISH = 56;

export interface Move {
  color: Color;
  pawn: number;
  from: Progress;
  to: Progress;
  captures: { color: Color; pawn: number }[];
}

export type Phase = 'roll' | 'move' | 'over';

export interface GameState {
  version: 1;
  config: GameConfig;
  pawns: Record<Color, Progress[]>;
  turn: number; // index dans config.players
  phase: Phase;
  dice: number | null;
  sixStreak: number;
  legalMoves: Move[];
  ranking: Color[];
  /** Dernier joueur qui a capturé chaque couleur (pour le bot Rancunier). */
  grudges: Partial<Record<Color, Color>>;
  moveCount: number;
  stats: Record<Color, { captures: number; captured: number; sixes: number; rolls: number }>;
}

export type Action =
  | { type: 'roll'; value: number }
  | { type: 'move'; pawn: number }
  | { type: 'nudge'; color: Color; pawn: number };

export type GameEvent =
  | { type: 'rolled'; color: Color; value: number }
  | { type: 'threeSixes'; color: Color }
  | { type: 'noMove'; color: Color; value: number }
  | { type: 'moved'; move: Move; path: Progress[] }
  | { type: 'captured'; by: Color; color: Color; pawn: number; from: Progress }
  | { type: 'pawnFinished'; color: Color; pawn: number }
  | { type: 'nudged'; color: Color; pawn: number; from: Progress; to: Progress }
  | { type: 'playerFinished'; color: Color; rank: number }
  | { type: 'extraTurn'; color: Color; reason: 'six' | 'capture' }
  | { type: 'turn'; color: Color }
  | { type: 'gameOver'; ranking: Color[] };

export class RuleError extends Error {}
