import { Command } from './sim/commands';
import { MapData } from './sim/mapgen';
import { GameSetup } from './sim/world';
import { ResourceBag } from './data/resources';

/** Entity snapshot layout: [id, kind, owner, x, y, hp] per entity. */
export const SNAP_STRIDE = 6;

export type ToWorker =
  | { t: 'init'; setup: GameSetup; localPlayer: number }
  | { t: 'cmd'; cmd: Command }
  | { t: 'speed'; mult: number }
  | { t: 'pause'; paused: boolean };

export interface PlayerSnap {
  res: ResourceBag;
  age: number;
}

export type FromWorker =
  | { t: 'ready'; map: MapData; players: GameSetup['players'] }
  | { t: 'snap'; tick: number; hash: number; ents: Int32Array; count: number; players: PlayerSnap[]; fog?: Uint8Array };
