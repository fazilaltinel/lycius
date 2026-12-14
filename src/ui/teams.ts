import { TRADE_RESOURCES, TRADE_LOT } from '../data/market';
import { HOLD_SECONDS, PACT_RATE } from '../data/treaties';
import type { Command } from '../sim/commands';
import { nationOf } from '../data/nations';
import { colorOf } from '../data/players';
import type { PlayerSnap } from '../protocol';
import type { GameSetup } from '../sim/world';
import { el } from './controls';
import { flagSvg } from './flags';

const DIFFICULTY: Record<string, string> = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard', tough: 'Tough' };

/**
 * Who plays with whom: your team first, then each rival team, with every
 * player's colour, nation, flag and current score. Opened by clicking the
 * score in the top bar.
 */
export class TeamsPanel {
  readonly el: HTMLElement;
  private rows = new Map<number, HTMLElement>();

  private offers = 0;
  private players?: PlayerSnap[];
  private controls = new Map<number, HTMLButtonElement>();
  private progress = new Map<number, HTMLElement>();

  constructor(parent: HTMLElement, setup: GameSetup, private local: number, issue: (cmd: Command) => void) {
    this.el = el('div', 'teams-panel');
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', 'Teams');
    if (setup.objective && setup.objective !== 'off') {
      const goal = setup.objective === 'dominion' ? 'more than half the rare sites' : 'two wonders';
      this.el.append(el('div', 'teams-note', `Hold ${goal} for ${HOLD_SECONDS}s to win.`));
    }
    const myTeam = setup.players[local]?.team;
    const teams = [...new Set(setup.players.map((p) => p.team))].sort((a, b) => (a === myTeam ? -1 : b === myTeam ? 1 : a - b));
    const rivals = teams.length - 1;
    for (const team of teams) {
      const members = setup.players.map((p, i) => ({ p, i })).filter(({ p }) => p.team === team);
      const mine = team === myTeam;
      const title = local < 0 ? `Team ${team}` : mine ? (members.length > 1 ? 'Your team' : 'You') : rivals > 1 ? `Enemy team ${team}` : 'Enemy team';
      const group = el('div', `teams-group${mine ? ' mine' : ''}`);
      group.appendChild(el('div', 'teams-title', title));
      for (const { p, i } of members) {
        const row = el('div', 'teams-row');
        const sw = el('span', 'teams-swatch');
        sw.style.background = colorOf(i).tint;
        const flag = el('span', 'teams-flag', flagSvg(p.nation));
        const who = i === local ? (p.name ? `${p.name} (you)` : 'You') : p.name ?? (p.ai ? `Computer ${i}` : `Player ${i + 1}`);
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
        if (i === members[0].i && setup.objective && setup.objective !== 'off') {
          const progress = el('div', 'teams-note');
          group.append(progress);
          this.progress.set(i, progress);
        }
        if (local >= 0 && i !== local) {
          const actions = el('div', 'team-actions');
          const pact = el('button', 'btn', 'Offer trade');
          pact.onclick = () => issue({ type: 'pact', target: i, offer: !(this.offers & (1 << i)) });
          this.controls.set(i, pact);
          actions.append(pact);
          if (mine) {
            const choice = el('select', 'input');
            choice.setAttribute('aria-label', 'Send supplies');
            for (const r of TRADE_RESOURCES) choice.append(new Option(r, r));
            const give = el('button', 'btn', `Give ${TRADE_LOT}`);
            give.onclick = () => issue({ type: 'gift', target: i, resource: TRADE_RESOURCES[choice.selectedIndex] });
            actions.append(choice, give);
          }
          group.append(actions);
        }
        this.rows.set(i, row);
      }
      this.el.appendChild(group);
    }
    if (teams.length === setup.players.length && setup.players.length > 2) this.el.appendChild(el('div', 'teams-note', 'Free for all: everyone is on their own.'));
    this.el.append(el('div', 'teams-note', `A pact adds +${PACT_RATE} wealth/min to both nations while both have markets and neither is embargoed. Rivals can still attack.`));
    parent.appendChild(this.el);
  }

  get open(): boolean { return this.el.classList.contains('show'); }

  show() {
    this.el.classList.add('show');
    if (this.players) this.update(this.players);
  }

  hide() {
    this.el.classList.remove('show');
  }

  toggle() {
    if (this.open) this.hide();
    else this.show();
  }

  /** Scores, and defeated players marked. */
  update(players: PlayerSnap[]) {
    this.players = players;
    this.offers = players[this.local]?.offers ?? 0;
    if (!this.open) return;
    for (const [i, row] of this.rows) {
      const p = players[i], pact = this.controls.get(i), progress = this.progress.get(i);
      if (progress) {
        const line = `Team holds ${p.sites} · ${p.held} / ${HOLD_SECONDS}s`;
        if (progress.textContent !== line) progress.textContent = line;
      }
      if (pact) {
        const incoming = p.offers & (1 << this.local);
        const label = this.offers & (1 << i) ? (incoming ? 'End pact' : 'Withdraw offer') : incoming ? 'Accept trade' : 'Offer trade';
        if (pact.textContent !== label) pact.textContent = label;
        pact.parentElement!.hidden = p.defeated || players[this.local].defeated;
        const select = pact.nextElementSibling as HTMLSelectElement | null;
        if (select) {
          const self = players[this.local], r = TRADE_RESOURCES[select.selectedIndex];
          (select.nextElementSibling as HTMLButtonElement).disabled = self.res[r] < TRADE_LOT || (r === 'oil' && Math.min(p.age, self.age) < 5) || !!(p.embargo || self.embargo);
        }
      }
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
