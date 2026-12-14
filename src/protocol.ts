import { Command } from './sim/commands';
import { SaveData } from './net/saves';
import { MapData } from './sim/mapgen';
import { CappedResource, GameSetup, PlayerStats, SimEvent } from './sim/world';
import { LibraryLine } from './data/tech';
import { Cost, UnitLine } from './data/entities';
import { ResourceBag } from './data/resources';

/**
 * Entity snapshot layout per entity:
 * [id, kind, owner, x, y, hp, build‰ (1000 = finished), task | working << 2 | attacking << 3, aux]
 * aux = working gatherers for buildings; attack target (when attacking) or task target for units.
 */
/** Per entity: id, kind, owner, x, y, hp, build or fuel, flags, aux, max hp, assimilation ticks left, id generation. */
export const SNAP_STRIDE = 12;

export interface QueueSnap {
  building: number;
  kinds: number[];
  /** Progress of the first item, ‰. */
  progress: number;
  rally: [number, number] | null;
}

export type ToWorker =
  | { t: 'init'; setup: GameSetup; localPlayer: number; online?: boolean }
  /** Multiplayer: a lockstep turn from the server. */
  | { t: 'turn'; tick: number; cmds: [number, Command][] }
  /**
   * Multiplayer: the turns after `from` up to `tick` (only those with commands are listed).
   * `rebuild`: start the game again from the first tick (rejoining after a reload, or repairing a desync).
   */
  | { t: 'resume'; rebuild: boolean; from: number; tick: number; turns: [number, [number, Command][]][] }
  | { t: 'cmd'; cmd: Command }
  | { t: 'speed'; mult: number }
  | { t: 'pause'; paused: boolean }
  | { t: 'save'; mode?: 'auto' | 'replay' }
  | { t: 'load'; data: SaveData; watch?: boolean };

export interface PlayerSnap {
  res: ResourceBag;
  rates: ResourceBag;
  rawRates: ResourceBag;
  caps: Record<CappedResource, number>;
  cityLimit: number;
  age: number;
  techs: number[];
  levels: Record<LibraryLine, number>;
  tiers: Record<UnitLine, number>;
  researching: number[];
  pop: number;
  popCap: number;
  defeated: boolean;
  offers: number;
  sites: number;
  held: number;
  stats: PlayerStats;
  score: number;
  /** What the next rocket and nuke cost (costs rise with each one held or fired). */
  missileCost: { rocket: Cost; nuke: Cost };
  /** Seconds of nuclear embargo left (markets earn nothing). */
  embargo: number;
  /** Seconds left to retake the captured capital (standard elimination), 0 if none. */
  capitalLost: number;
}

export type FromWorker =
  /** Multiplayer: the state hash at a tick, for the server's desync check. */
  | { t: 'hash'; tick: number; hash: number }
  /** Multiplayer: ticks still to run to catch up with the game (0: caught up). */
  | { t: 'catchup'; behind: number }
  | { t: 'ready'; map: MapData; players: GameSetup['players'] }
  | { t: 'saved'; data: SaveData; mode?: 'auto' | 'replay' }
  | { t: 'loading'; done: number; total: number }
  | { t: 'replayEnd'; matched: boolean }
  | { t: 'replayMismatch' }
  | {
      t: 'snap';
      tick: number; hash: number; ents: Int32Array; count: number; players: PlayerSnap[];
      /** Live wild animals: [index, kind, x, y, food‰, hunters] each. */
      animals: Int32Array;
      fog?: Uint8Array;
      /** Sent when borders change. */
      territory?: Int8Array;
      /** Local player's training queues and rally points. */
      queues: QueueSnap[];
      /** Sim events since the previous snapshot. */
      events: SimEvent[];
      /** Nuclear launches so far (doomsday clock). */
      doomsday: number;
      /** Launches that end the world. */
      doomsdayLimit: number;
      /** Names of the cities standing: [entity id, name]. */
      cities: [number, string][];
      /** Ruins already collected (deposit indices). */
      ruins: number[];
      /** Market price per lot of 100, in wealth (TRADE_RESOURCES order). */
      prices: number[];
      /** Average milliseconds per simulation tick (performance readout). */
      stepMs: number;
    };
