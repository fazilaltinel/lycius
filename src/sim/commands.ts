import type { TradeResource } from '../data/market';
/** Army formations, as in RoN: the shape a group takes and holds while it marches. */
export type Formation = 'line' | 'box' | 'column' | 'wedge';

// Every player and AI action enters the sim as a command. In solo play the
// queue is local; in multiplayer the same commands travel over lockstep.
export type Command =
  | { type: 'pact'; target: number; offer: boolean }
  | { type: 'gift'; target: number; resource: TradeResource }
  | { type: 'move'; ids: number[]; x: number; y: number; queue?: boolean; formation?: Formation }
  | { type: 'stop'; ids: number[] }
  /** Place a building and send citizens to construct it. */
  | { type: 'build'; ids: number[]; kind: number; x: number; y: number }
  /** Build, repair or gather at one of your buildings. */
  | { type: 'work'; ids: number[]; target: number }
  /** Citizens hunt a wild animal (index into the world's wildlife). */
  | { type: 'hunt'; ids: number[]; animal: number }
  | { type: 'train'; building: number; kind: number; count: number }
  | { type: 'cancelTrain'; building: number; index: number }
  | { type: 'rally'; building: number; x: number; y: number }
  | { type: 'attack'; ids: number[]; target: number }
  | { type: 'attackMove'; ids: number[]; x: number; y: number; formation?: Formation }
  | { type: 'surrender' }
  /** Fire a stored missile (a nuke unless `missile` says rocket) from a silo at a map point. */
  | { type: 'launch'; silo: number; x: number; y: number; missile?: 'rocket' | 'nuke' }
  /** Buy or sell lots of 100 at a market you own, for wealth. */
  | { type: 'trade'; resource: TradeResource; buy: boolean; lots: number }
  /** Land units walk to a transport and board it. */
  | { type: 'board'; ids: number[]; transport: number }
  /** A transport sails to the nearest shore by (x, y) and lands its cargo. */
  | { type: 'unload'; transport: number; x: number; y: number };

export interface StampedCommand {
  tick: number;
  player: number;
  cmd: Command;
}
