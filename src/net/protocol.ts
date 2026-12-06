/**
 * Messages between the game and the multiplayer server (fazilaltinel/lycius-server,
 * src/protocol.ts, which explains the whole exchange). Keep the two copies in step:
 * any change to a message's shape raises PROTOCOL_VERSION in both repositories.
 */
export const PROTOCOL_VERSION = 2;

export interface SlotInfo {
  kind: 'human' | 'ai';
  name: string;
  nation: string;
  color: number;
  team: number;
  difficulty?: string;
  ready: boolean;
}

/** Game → server. */
export type ClientMessage =
  | { t: 'hello'; protocol: number; game: string }
  | { t: 'create'; name: string; listed?: boolean }
  | { t: 'join'; code: string; name: string }
  | { t: 'rejoin'; code: string; token: string; from: number }
  | { t: 'leave' }
  | { t: 'list' }
  | { t: 'listed'; listed: boolean }
  | { t: 'slot'; nation?: string; color?: number; team?: number }
  | { t: 'ready'; ready: boolean }
  | { t: 'settings'; settings: Record<string, unknown> }
  | { t: 'addAi' }
  | { t: 'aiSlot'; index: number; nation?: string; color?: number; team?: number; difficulty?: string }
  | { t: 'removeSlot'; index: number }
  | { t: 'start' }
  | { t: 'cmd'; cmd: Record<string, unknown> }
  | { t: 'hash'; tick: number; hash: number }
  | { t: 'chat'; text: string };

/** Server → game. */
export type ServerMessage =
  | { t: 'welcome'; protocol: number; server: string; version: string }
  | { t: 'error'; code: string; message: string }
  | { t: 'seat'; code: string; token: string }
  | { t: 'room'; code: string; you: number; host: number; slots: SlotInfo[]; settings: Record<string, unknown>; started: boolean; listed: boolean }
  | { t: 'games'; games: OpenGame[] }
  | { t: 'start'; you: number; slots: SlotInfo[]; settings: Record<string, unknown> }
  | { t: 'resume'; you: number; slots: SlotInfo[]; settings: Record<string, unknown>; from: number; tick: number; turns: [number, [number, Record<string, unknown>][]][]; reason: 'rejoin' | 'resync' }
  | { t: 'turn'; tick: number; cmds: [number, Record<string, unknown>][] }
  | { t: 'desync'; tick: number }
  | { t: 'away'; slot: number; name: string }
  | { t: 'back'; slot: number; name: string }
  | { t: 'left'; slot: number; name: string }
  | { t: 'chat'; from: string; text: string }
  | { t: 'closed'; reason: string };

/** A lobby waiting for players, as the server lists it. */
export interface OpenGame {
  code: string;
  host: string;
  players: number;
  max: number;
  mapType?: unknown;
  mapSize?: unknown;
  startAge?: unknown;
}
