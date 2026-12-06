/** Player settings, saved in localStorage. */
export interface Settings {
  master: number;
  sfx: number;
  music: number;
  edgeScroll: boolean;
  /** Camera pan speed multiplier. */
  panSpeed: number;
  shadows: boolean;
  /** Render resolution relative to the screen (0.5–1). */
  resolution: number;
  /** Lower the resolution a little when the frame rate drops, and raise it back when it recovers. */
  autoResolution: boolean;
  showFps: boolean;
  /** Multiplayer server address (WebSocket). */
  server: string;
  /** Name shown to other players in multiplayer. */
  playerName: string;
}

/** The official server; a game run locally talks to a server run locally. */
export const OFFICIAL_SERVER = 'wss://play.lycius.io/ws';
const defaultServer = () =>
  typeof location !== 'undefined' && (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? 'ws://localhost:8787/ws' : OFFICIAL_SERVER;

const KEY = 'lycius.settings.v1';

export const DEFAULT_SETTINGS: Settings = {
  master: 0.8,
  sfx: 0.8,
  music: 0.4,
  edgeScroll: true,
  panSpeed: 1,
  shadows: true,
  resolution: 1,
  autoResolution: true,
  showFps: false,
  server: defaultServer(),
  playerName: '',
};

type Listener = (s: Settings) => void;

class SettingsStore {
  private value: Settings;
  private listeners = new Set<Listener>();

  constructor() {
    let stored: Partial<Settings> = {};
    try {
      stored = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    } catch {
      stored = {};
    }
    this.value = { ...DEFAULT_SETTINGS, ...stored };
  }

  get(): Settings {
    return this.value;
  }

  set(patch: Partial<Settings>) {
    this.value = { ...this.value, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      /* private mode: keep in memory */
    }
    for (const l of this.listeners) l(this.value);
  }

  /** Calls `l` now and on every change. Returns an unsubscribe function. */
  watch(l: Listener): () => void {
    this.listeners.add(l);
    l(this.value);
    return () => this.listeners.delete(l);
  }
}

export const settings = new SettingsStore();

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

/** Settings dialog, usable from the main menu and the in-game menu. */
export function openSettings(parent: HTMLElement, onClose?: () => void) {
  const root = el('div', 'overlay show');
  const card = el('div', 'dialog settings-dialog');
  card.appendChild(el('h2', 'dialog-title', 'Settings'));
  const s = settings.get();

  const section = (title: string) => card.appendChild(el('div', 'label set-section', title));
  const slider = (label: string, key: 'master' | 'sfx' | 'music' | 'panSpeed' | 'resolution', min: number, max: number, step: number, fmt: (v: number) => string) => {
    const row = el('label', 'set-row');
    const val = el('span', 'num set-val', fmt(s[key]));
    const input = el('input', 'range') as HTMLInputElement;
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(s[key]);
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = fmt(v);
      settings.set({ [key]: v } as Partial<Settings>);
    });
    row.append(el('span', 'set-name', label), input, val);
    card.appendChild(row);
  };
  const toggle = (label: string, key: 'edgeScroll' | 'shadows' | 'showFps' | 'autoResolution') => {
    const row = el('label', 'set-row');
    const input = el('input', 'check') as HTMLInputElement;
    input.type = 'checkbox';
    input.checked = s[key];
    input.addEventListener('change', () => settings.set({ [key]: input.checked } as Partial<Settings>));
    row.append(el('span', 'set-name', label), input, el('span'));
    card.appendChild(row);
  };
  const pct = (v: number) => `${Math.round(v * 100)}%`;

  section('Audio');
  slider('Master', 'master', 0, 1, 0.05, pct);
  slider('Effects', 'sfx', 0, 1, 0.05, pct);
  slider('Music', 'music', 0, 1, 0.05, pct);
  section('Camera');
  slider('Pan speed', 'panSpeed', 0.5, 2, 0.1, (v) => `${v.toFixed(1)}×`);
  toggle('Scroll at screen edges', 'edgeScroll');
  section('Graphics');
  toggle('Shadows', 'shadows');
  slider('Resolution', 'resolution', 0.5, 1, 0.05, pct);
  toggle('Adapt resolution to keep the game smooth', 'autoResolution');
  toggle('Show FPS', 'showFps');
  section('Multiplayer');
  {
    const row = el('label', 'set-row');
    const input = el('input', 'input set-text') as HTMLInputElement;
    input.value = settings.get().server;
    input.spellcheck = false;
    input.placeholder = OFFICIAL_SERVER;
    input.addEventListener('change', () => settings.set({ server: input.value.trim() || DEFAULT_SETTINGS.server }));
    row.title = 'The multiplayer server to use. Leave it as it is for the official server, or enter the address of one you or a friend runs.';
    row.append(el('span', 'set-name', 'Server'), input, el('span'));
    card.appendChild(row);
  }

  const actions = el('div', 'dialog-actions');
  const reset = el('button', 'btn ghost', '<span>Defaults</span>');
  reset.addEventListener('click', () => {
    settings.set({ ...DEFAULT_SETTINGS });
    root.remove();
    openSettings(parent, onClose);
  });
  const done = el('button', 'btn primary', '<span>Done</span>');
  const close = () => { root.remove(); onClose?.(); };
  done.addEventListener('click', close);
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  actions.append(reset, done);
  card.appendChild(actions);
  root.appendChild(card);
  parent.appendChild(root);
}
