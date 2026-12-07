import { nationOf } from '../data/nations';
import { colorOf } from '../data/players';
import type { PlayerSnap } from '../protocol';
import type { GameSetup } from '../sim/world';
import { el } from './controls';
import { flagSvg } from './flags';

const DIFFICULTY: Record<string, string> = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard', tough: 'Tough' };

/**
 * Who plays with whom: your team first, then each rival team, with every
 * player's colour, nation, flag and current score. Opened from the score in
 * the top bar, and shown by itself for a while when the game starts.
 */
export class TeamsPanel {
  readonly el: HTMLElement;
  private rows = new Map<number, HTMLElement>();
  private hideTimer = 0;

  constructor(parent: HTMLElement, setup: GameSetup, local: number) {
    this.el = el('div', 'teams-panel');
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Teams');
    const myTeam = setup.players[local]?.team;
    const teams = [...new Set(setup.players.map((p) => p.team))].sort((a, b) => (a === myTeam ? -1 : b === myTeam ? 1 : a - b));
    const rivals = teams.length - 1;
    for (const team of teams) {
      const members = setup.players.map((p, i) => ({ p, i })).filter(({ p }) => p.team === team);
      const mine = team === myTeam;
      const title = mine ? (members.length > 1 ? 'Your team' : 'You') : rivals > 1 ? `Enemy team ${team}` : 'Enemy team';
      const group = el('div', `teams-group${mine ? ' mine' : ''}`);
      group.appendChild(el('div', 'teams-title', title));
      for (const { p, i } of members) {
        const row = el('div', 'teams-row');
        const sw = el('span', 'teams-swatch');
        sw.style.background = colorOf(i).tint;
        const flag = el('span', 'teams-flag', flagSvg(p.nation));
        const who = i === local ? (p.name ? `${p.name} (you)` : 'You') : p.name ?? `Computer ${i}`;
        const nation = nationOf(p.nation).name;
        const detail = p.ai ? `${nation} · ${DIFFICULTY[p.difficulty ?? 'moderate']}` : nation;
        const text = el('span', 'teams-text');
        text.append(el('span', 'teams-name'), el('span', 'teams-nation'));
        text.children[0].textContent = who;
        text.children[1].textContent = detail;
        const state = el('span', 'teams-state');
        const score = el('span', 'teams-score', '0');
        row.append(sw, flag, text, state, score);
        group.appendChild(row);
        this.rows.set(i, row);
      }
      this.el.appendChild(group);
    }
    if (teams.length === setup.players.length && setup.players.length > 2) this.el.appendChild(el('div', 'teams-note', 'Free for all: everyone is on their own.'));
    parent.appendChild(this.el);
  }

  get open(): boolean { return this.el.classList.contains('show'); }

  /** Show the panel; with `ms`, hide it again after that long (unless opened by hand meanwhile). */
  show(ms = 0) {
    clearTimeout(this.hideTimer);
    this.el.classList.add('show');
    if (ms) this.hideTimer = window.setTimeout(() => this.hide(), ms);
  }

  hide() {
    clearTimeout(this.hideTimer);
    this.el.classList.remove('show');
  }

  toggle() {
    if (this.open) this.hide();
    else this.show();
  }

  /** Scores, and defeated players marked. */
  update(players: PlayerSnap[]) {
    for (const [i, row] of this.rows) {
      const score = (players[i]?.score ?? 0).toLocaleString('en-US');
      const scoreEl = row.querySelector('.teams-score')!;
      if (scoreEl.textContent !== score) scoreEl.textContent = score;
      const out = !!players[i]?.defeated;
      if (row.classList.contains('out') === out) continue;
      row.classList.toggle('out', out);
      row.querySelector('.teams-state')!.textContent = out ? 'Defeated' : '';
    }
  }
}
