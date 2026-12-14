import { el } from './controls';
import { settings } from './settings';

interface Result {
  time: number;
  outcome: 'Win' | 'Loss' | 'Draw';
  nation: string;
  map: string;
  online: boolean;
  seconds: number;
  score: number;
}
const KEY = 'lycius.matches.v1';

function history(): Result[] {
  try {
    const rows = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(rows) ? rows.filter(r => r && Number.isFinite(r.time) && Number.isFinite(r.score)
      && Number.isFinite(r.seconds) && ['Win', 'Loss', 'Draw'].includes(r.outcome)).slice(0, 30) : [];
  } catch { return []; }
}

/** Store results on this browser only, without opponent names or chat. */
export function rememberMatch(result: Result) {
  try { localStorage.setItem(KEY, JSON.stringify([result, ...history()].slice(0, 30))); } catch { /* storage unavailable */ }
}

/** Recent results and the display name shared with the multiplayer lobby. */
export function showProfile(panel: HTMLElement, back: () => void) {
  panel.className = 'menu-panel lobby';
  const head = el('div', 'lobby-head');
  const close = el('button', 'btn ghost', 'Back');
  close.onclick = back;
  head.append(el('h2', 'lobby-title', 'Player profile'), close);
  const name = el('input', 'input');
  name.maxLength = 20;
  name.placeholder = 'Your multiplayer name';
  name.setAttribute('aria-label', 'Multiplayer name');
  name.value = settings.get().playerName;
  name.oninput = () => settings.set({ playerName: name.value.trim() });
  const games = history();
  const stats = el('div', 'label', `Recent matches · ${games.length} played · ${games.filter(r => r.outcome === 'Win').length} won`);
  panel.replaceChildren(head, name, stats, el('div', 'muted', 'The last 30 results on this browser. Replays and spectating are excluded.'));
  const list = el('div', 'saves');
  for (const r of games) {
    const row = el('div', 'save-row');
    const details = el('div');
    const title = el('div', 'save-name');
    title.textContent = `${r.outcome} · ${r.nation} · ${r.map}`;
    const when = el('div', 'save-sub');
    when.textContent = `${new Date(r.time).toLocaleString()} · ${r.online ? 'Online' : 'Solo'} · ${Math.floor(r.seconds / 60)}m ${Math.floor(r.seconds % 60)}s`;
    details.append(title, when);
    row.append(details, el('span', 'label', `${r.score.toLocaleString()} points`));
    list.append(row);
  }
  panel.append(list);
}
