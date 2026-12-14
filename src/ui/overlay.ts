import type { BattleReport } from './report';
import { nationOf } from '../data/nations';
import { flagSvg } from './flags';
import { PLAYER_COLORS } from '../data/players';
import { PlayerSnap } from '../protocol';
import { GameSetup } from '../sim/world';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

export interface PauseHandlers {
  resume: () => void;
  speed: (mult: number) => void;
  surrender: () => void;
  quit: () => void;
  settings: () => void;
  save: () => void;
  watching: () => boolean;
}

/** In-game menu (F10). In solo play the game pauses while it is open; online it keeps running, and there is no speed or saving. */
export class PauseMenu {
  private root: HTMLElement;
  open = false;
  private speed = 1;

  constructor(parent: HTMLElement, private online: boolean, private h: PauseHandlers) {
    this.root = el('div', 'overlay');
    this.root.addEventListener('mousedown', (e) => { if (e.target === this.root) this.close(); });
    parent.appendChild(this.root);
  }

  toggle() {
    if (this.open) this.close();
    else this.show();
  }

  show() {
    this.open = true;
    this.root.innerHTML = '';
    const card = el('div', 'dialog');
    card.appendChild(el('h2', 'dialog-title', this.online ? 'Game menu' : 'Paused'));
    const btn = (label: string, cls: string, fn: () => void) => {
      const b = el('button', `btn ${cls}`, `<span>${label}</span>`);
      b.addEventListener('click', fn);
      card.appendChild(b);
      return b;
    };
    btn('Resume', 'primary wide', () => this.close());
    if (this.online) card.appendChild(el('p', 'dialog-text', 'This is an online game: it keeps running while this menu is open.'));
    const speedRow = el('div', 'dialog-row');
    if (this.online) speedRow.style.display = 'none';
    speedRow.appendChild(el('span', 'label', 'Game speed'));
    const seg = el('div', 'seg');
    for (const m of [0.5, 1, 1.5, 2]) {
      const b = el('button', 'seg-btn' + (m === this.speed ? ' on' : ''), `${m}×`);
      b.addEventListener('click', () => {
        this.speed = m;
        this.h.speed(m);
        seg.querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
      });
      seg.appendChild(b);
    }
    speedRow.appendChild(seg);
    card.appendChild(speedRow);
    let confirm = false;
    const sur = btn('Surrender', 'ghost wide danger', () => {
      if (!confirm) {
        confirm = true;
        sur.querySelector('span')!.textContent = 'Click again to surrender';
        return;
      }
      this.close();
      this.h.surrender();
    });
    const saveBtn = btn('Save game', 'ghost wide', () => {
      this.h.save();
      saveBtn.querySelector('span')!.textContent = 'Saved';
    });
    if (this.online || this.h.watching()) saveBtn.style.display = 'none';
    if (this.h.watching()) sur.style.display = 'none';
    btn('Settings', 'ghost wide', () => this.h.settings());
    btn('Quit to main menu', 'ghost wide', () => this.h.quit());
    this.root.appendChild(card);
    this.root.classList.add('show');
    this.h.speed(0);
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.root.classList.remove('show');
    this.h.resume();
    this.h.speed(this.speed);
  }
}

/** Victory / defeat summary with per-player stats. */
export type EndResult = 'win' | 'loss' | 'score-win' | 'score-loss' | 'armageddon';

export function showEndScreen(
  parent: HTMLElement,
  result: EndResult,
  setup: GameSetup,
  players: PlayerSnap[],
  seconds: number,
  onMenu: () => void,
  onWatch: (() => void) | null,
  winnerName?: string,
  /** This machine's player number (not 0 in online games). */
  local = 0,
  reason?: string,
  report?: BattleReport,
): HTMLElement {
  document.querySelectorAll('.overlay.end').forEach((o) => o.remove());
  const root = el('div', 'overlay show end');
  const card = el('div', 'dialog wide');
  const won = result === 'win' || result === 'score-win';
  const title = result === 'armageddon' ? 'Armageddon' : local < 0 ? 'Match over' : won ? 'Victory' : 'Defeat';
  const sub = local < 0 && winnerName ? `${winnerName} won the game.` : reason === 'wonders' ? 'The winning team held two wonders for two minutes.'
    : reason === 'dominion' ? 'The winning team held a majority of rare sites for two minutes.' : {
    win: 'Your team defeated every rival nation.',
    loss: winnerName ? `${winnerName} won the game.` : 'Your nation has fallen.',
    'score-win': 'Time is up, and your score leads.',
    'score-loss': 'Time is up, and a rival leads on score.',
    armageddon: 'The doomsday clock struck midnight. Nobody wins.',
  }[result];
  card.appendChild(el('div', `end-title ${won ? 'win' : 'loss'}`, title));
  const m = Math.floor(seconds / 60), s = Math.floor(seconds % 60);
  card.appendChild(el('div', 'end-sub', `${sub} · ${m}:${String(s).padStart(2, '0')}`));
  const t = el('table', 'stats-table');
  t.innerHTML = '<thead><tr><th>Player</th><th>Score</th><th>Units trained</th><th>Kills</th><th>Losses</th><th>Buildings razed</th><th>Cities captured</th></tr></thead>';
  const body = el('tbody');
  players.forEach((p, i) => {
    const ps = setup.players[i];
    const name = i === local ? 'You' : ps.name ?? (ps.ai ? `Computer ${i}` : `Player ${i + 1}`);
    const nation = nationOf(ps.nation).name;
    const tr = el('tr', p.defeated ? 'out' : '');
    tr.innerHTML = `<td><span class="swatch" style="background:${PLAYER_COLORS[ps.color].tint}"></span><span class="flag-sm">${flagSvg(ps.nation)}</span><span class="player-name"></span><span class="muted"> · ${nation}</span></td>` +
      `<td>${p.score.toLocaleString('en-US')}</td><td>${p.stats.unitsTrained}</td><td>${p.stats.kills}</td><td>${p.stats.unitsLost}</td><td>${p.stats.buildingsRazed}</td><td>${p.stats.citiesCaptured}</td>`;
    tr.querySelector('.player-name')!.textContent = name;
    body.appendChild(tr);
  });
  t.appendChild(body);
  card.appendChild(t);
  if (report) {
    report.sample(seconds, players, true);
    card.append(report.chart());
  }
  const row = el('div', 'dialog-actions');
  if (onWatch) {
    const w = el('button', 'btn ghost', '<span>Keep watching</span>');
    w.addEventListener('click', () => { root.remove(); onWatch(); });
    row.appendChild(w);
  }
  const menu = el('button', 'btn primary', '<span>Main menu</span>');
  menu.addEventListener('click', onMenu);
  row.appendChild(menu);
  card.appendChild(row);
  root.appendChild(card);
  parent.appendChild(root);
  return root;
}
