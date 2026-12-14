import { StampedCommand } from '../sim/commands';
import { GameSetup } from '../sim/world';

/**
 * A saved game is the setup plus every player command: the sim is
 * deterministic, so replaying them rebuilds the exact same world
 * (AI decisions included). `hash` checks that the replay matched.
 */
export interface SaveData {
  version: 1;
  setup: GameSetup;
  localPlayer: number;
  tick: number;
  hash: number;
  log: StampedCommand[];
}

export interface SaveMeta {
  id: string;
  name: string;
  savedAt: number;
  tick: number;
  auto: boolean;
  summary: string;
}

const DB = 'lycius';
const STORE = 'saves';
// A previous development build stored a completed match alongside playable saves.
const FINISHED_MATCH = 'last-replay';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'meta.id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then((db) => new Promise<T>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

export async function writeSave(meta: SaveMeta, data: SaveData): Promise<void> {
  await tx('readwrite', (s) => s.put({ meta, data }));
}

export async function readSave(id: string): Promise<SaveData | null> {
  if (id === FINISHED_MATCH) return null;
  const row = await tx<{ meta: SaveMeta; data: SaveData } | undefined>('readonly', (s) => s.get(id));
  return row?.data ?? null;
}

export async function listSaves(): Promise<SaveMeta[]> {
  const rows = await tx<{ meta: SaveMeta }[]>('readonly', (s) => s.getAll());
  return rows.map((r) => r.meta).filter(m => m.id !== FINISHED_MATCH).sort((a, b) => b.savedAt - a.savedAt);
}

export async function deleteSave(id: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(id));
}

/** Keep the newest `keep` manual saves. */
export async function pruneSaves(keep = 8): Promise<void> {
  const manual = (await listSaves()).filter((m) => !m.auto);
  for (const m of manual.slice(keep)) await deleteSave(m.id);
}

const ENDED_KEY = 'lycius-game-ended';

/**
 * The game in progress is over for this player (lost, won or ended): its
 * autosave goes, and saves made before now stop being offered as "Continue".
 * Manual saves stay in "Load game".
 */
export async function markGameEnded(): Promise<void> {
  try { localStorage.setItem(ENDED_KEY, String(Date.now())); } catch { /* storage full or blocked: Continue just stays */ }
  await deleteSave('auto').catch(() => {});
}

/** The save "Continue" should resume: the newest one, unless its game has ended since. */
export function continueSave(list: SaveMeta[]): SaveMeta | null {
  const latest = list.find(m => m.id !== FINISHED_MATCH);
  if (!latest) return null;
  let ended = 0;
  try { ended = Number(localStorage.getItem(ENDED_KEY)) || 0; } catch { /* no storage: nothing has ended */ }
  return latest.savedAt > ended ? latest : null;
}
