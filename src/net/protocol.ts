import type { Color, GameEvent, GameState, HouseRules } from '../core/types';
import type { ThrowInput } from '../physics/dice';

export interface SeatInfo {
  color: Color;
  name: string;
  kind: 'human' | 'bot';
  connected: boolean;
}

export type ClientMsg =
  | { t: 'create'; name: string; rules: Partial<HouseRules>; pawnsPerPlayer: number; seats: number }
  | { t: 'join'; name: string; code: string }
  | { t: 'quick'; name: string; seats: number }
  | { t: 'rejoin'; code: string; token: string }
  | { t: 'start' }
  | { t: 'throw'; dirX: number; dirZ: number; power: number }
  | { t: 'move'; pawn: number }
  | { t: 'leave' };

export type ServerMsg =
  | { t: 'room'; code: string; seats: SeatInfo[]; you: Color; host: boolean; max: number; token: string }
  | { t: 'start'; state: GameState; you: Color }
  /** Retour d'un joueur après une coupure : état complet de la partie. */
  | { t: 'resume'; code: string; seats: SeatInfo[]; you: Color; max: number; token: string; state: GameState }
  | { t: 'thrown'; input: ThrowInput; value: number; displaced: string[]; events: GameEvent[]; state: GameState }
  | { t: 'moved'; pawn: number; events: GameEvent[]; state: GameState }
  | { t: 'seat'; color: Color; kind: 'human' | 'bot'; connected: boolean; name: string }
  | { t: 'error'; msg: string };
