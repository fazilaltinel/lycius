/**
 * This browser's seat in an online game: the private token the server gave us,
 * kept so the player can rejoin after a dropped connection or a page reload.
 */
export interface Seat {
  server: string;
  code: string;
  token: string;
  /** When the game started or was last rejoined (ms). */
  at: number;
}

const KEY = 'lycius.seat.v1';
/** Offer rejoining only within this long (the server's grace period is shorter; this covers long games kept open). */
const OFFER_MS = 2 * 60 * 60 * 1000;

export function saveSeat(seat: Seat) {
  try { localStorage.setItem(KEY, JSON.stringify(seat)); } catch { /* private mode */ }
}

export function loadSeat(): Seat | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Seat | null;
    if (!s || typeof s.token !== 'string' || Date.now() - s.at > OFFER_MS) return null;
    return s;
  } catch {
    return null;
  }
}

export function clearSeat() {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}
