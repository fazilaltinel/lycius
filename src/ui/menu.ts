import { NATIONS, nationId, nationOf } from '../data/nations';
import { flagSvg } from './flags';
import { AGES } from '../data/ages';
import { NATION_BONUS } from '../data/bonuses';
import { openSettings } from './settings';
import { openCredits } from './credits';
import { deleteSave, SaveMeta } from '../net/saves';
import { PLAYER_COLORS } from '../data/players';
import { MapPreview } from './mappreview';
import { StartResources } from '../data/resources';
import { MapSize, MapType } from '../data/terrain';
import { MAP_STYLES, mapStyle, RANDOM_MAP } from '../data/maps';
import { Difficulty, GameSetup, PlayerSetup } from '../sim/world';
import { ICONS } from './icons';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};


interface SlotState extends PlayerSetup {
  difficulty: Difficulty;
}

/** Main menu, skirmish lobby and how-to-play. Calls `onStart` with a full game setup. */
export class MainMenu {
  readonly root: HTMLElement;
  private panel: HTMLElement;
  private slots: SlotState[] = [
    { nation: 'tauria', color: 0, team: 1, ai: false, difficulty: 'moderate' },
    { nation: 'kutaria', color: 2, team: 2, ai: true, difficulty: 'moderate' },
  ];
  private settings = {
    mapType: 'anatolian-plateau' as MapType,
    mapSize: 'medium' as MapSize,
    startResources: 'deathmatch' as StartResources,
    timeLimit: 0,
    startAge: 0,
    mapVisibility: 'normal' as 'normal' | 'explored' | 'revealed',
    seed: newSeed(),
  };

  constructor(
    parent: HTMLElement,
    private onStart: (setup: GameSetup) => void,
    private onLoad: (id: string) => void = () => {},
    private saves: () => Promise<SaveMeta[]> = async () => [],
  ) {
    this.root = el('div', 'menu');
    this.panel = el('div', 'menu-panel');
    this.root.appendChild(this.panel);
    parent.appendChild(this.root);
    this.showHome();
  }

  destroy() {
    this.root.remove();
  }

  // ------------------------------------------------------------ home

  private showHome() {
    this.panel.className = 'menu-panel home';
    this.panel.innerHTML = '';
    const logo = el('img', 'menu-logo');
    (logo as HTMLImageElement).src = '/brand/lycius-horizontal.svg';
    (logo as HTMLImageElement).alt = 'Lycius';
    const tag = el('div', 'menu-tag', 'Build · Command · Conquer');
    const nav = el('nav', 'menu-nav');
    const item = (label: string, sub: string, onClick: (() => void) | null) => {
      const b = el('button', 'menu-item', `<span class="mi-label">${label}</span><span class="mi-sub">${sub}</span>`);
      if (onClick) b.addEventListener('click', onClick);
      else b.disabled = true;
      nav.appendChild(b);
    };
    const cont = el('button', 'menu-item', '<span class="mi-label">Continue</span><span class="mi-sub">&nbsp;</span>') as HTMLButtonElement;
    cont.style.display = 'none';
    nav.appendChild(cont);
    void this.saves().then((list) => {
      if (!list.length) return;
      const latest = list[0];
      cont.style.display = '';
      cont.querySelector('.mi-sub')!.textContent = latest.summary;
      cont.addEventListener('click', () => this.onLoad(latest.id));
    });
    item('Skirmish', 'Play against the computer', () => this.showSkirmish());
    item('Load game', 'Saved and autosaved games', () => this.showLoad());
    item('Multiplayer', 'Coming soon', null);
    item('How to play', 'Controls and the basics', () => this.showHelp());
    item('Settings', 'Audio, camera and graphics', () => openSettings(document.getElementById('ui')!));
    item('Credits', 'Art and licences', () => openCredits(document.getElementById('ui')!));
    this.panel.append(logo, tag, nav);
  }

  // ------------------------------------------------------------ skirmish lobby

  private showSkirmish() {
    this.panel.className = 'menu-panel lobby';
    this.render();
  }

  private preview = new MapPreview();

  /** Redraw the map preview for the current settings and players. */
  private updatePreview() {
    const st = this.settings;
    this.preview.show(st.mapType === RANDOM_MAP ? null : {
      seed: st.seed, size: st.mapSize, type: st.mapType, players: this.slots.length, teams: this.slots.map((s) => s.team),
    });
  }

  private render() {
    const p = this.panel;
    p.innerHTML = '';
    const head = el('div', 'lobby-head');
    const back = el('button', 'btn ghost', `${ICONS.back}<span>Back</span>`);
    back.addEventListener('click', () => this.showHome());
    head.append(el('h2', 'lobby-title', 'Skirmish'), back);
    p.appendChild(head);

    // Players table
    const sec = el('section', 'lobby-sec');
    sec.appendChild(el('div', 'label', 'Players'));
    const table = el('div', 'slots');
    const hdr = el('div', 'slot hdr', '<span></span><span>Player</span><span>Nation</span><span>Team</span><span>Difficulty</span><span></span>');
    table.appendChild(hdr);
    this.slots.forEach((s, i) => {
      const row = el('div', 'slot');
      const sw = el('span', 'swatch');
      sw.style.background = PLAYER_COLORS[s.color].tint;
      sw.title = PLAYER_COLORS[s.color].name;
      sw.addEventListener('click', () => { s.color = this.nextColor(s.color); this.render(); });
      const name = el('span', 'slot-name', s.ai ? `Computer ${i}` : 'You');
      s.nation = nationId(s.nation);
      const nation = el('span', 'slot-nation');
      const pick = select(NATIONS.map((n) => [n.id, n.name]), s.nation, (v) => {
        s.nation = v;
        // A player takes their nation's colour unless someone else already has it.
        const want = nationOf(v).colorIndex;
        if (!this.slots.some((o) => o !== s && o.color === want)) s.color = want;
      });
      pick.title = `${nationOf(s.nation).title}: ${NATION_BONUS[nationId(s.nation)].text}`;
      pick.addEventListener('change', () => this.render());
      nation.innerHTML = flagSvg(s.nation);
      nation.appendChild(pick);
      const team = select([1, 2, 3, 4].map((t) => [String(t), `Team ${t}`]), String(s.team), (v) => { s.team = Number(v); this.updatePreview(); });
      const diff = s.ai
        ? select([['easy', 'Easy'], ['moderate', 'Moderate'], ['hard', 'Hard'], ['tough', 'Tough']], s.difficulty, (v) => { s.difficulty = v as Difficulty; })
        : el('span', 'muted', '—');
      const rm = el('button', 'icon-btn', ICONS.stop);
      rm.title = 'Remove';
      if (!s.ai) rm.style.visibility = 'hidden';
      rm.addEventListener('click', () => { this.slots.splice(i, 1); this.render(); });
      row.append(sw, name, nation, team, diff, rm);
      table.appendChild(row);
    });
    sec.appendChild(table);
    if (this.slots[0]) {
      const n = nationOf(this.slots[0].nation);
      sec.appendChild(el('div', 'nation-card',
        `${flagSvg(n.id)}<div><div class="nc-name">${n.name}<span>${n.title}</span></div>` +
        `<div class="nc-focus">${n.focus}</div><div class="nc-bonus">${NATION_BONUS[n.id].text}</div>` +
        `<div class="nc-motto">“${n.motto}”</div></div>`));
    }
    if (this.slots.length < 4) {
      const add = el('button', 'btn ghost small', `${ICONS.pop}<span>Add computer player</span>`);
      add.addEventListener('click', () => {
        const used = new Set(this.slots.map((x) => x.color));
        const taken = new Set(this.slots.map((x) => nationId(x.nation)));
        const nation = (NATIONS.find((n) => !taken.has(n.id)) ?? NATIONS[this.slots.length % NATIONS.length]).id;
        const own = nationOf(nation).colorIndex;
        const color = used.has(own) ? [0, 1, 2, 3, 4, 5, 6, 7].find((c) => !used.has(c))! : own;
        this.slots.push({ nation, color, team: Math.min(4, this.slots.length + 1), ai: true, difficulty: 'moderate' });
        this.render();
      });
      sec.appendChild(add);
    }
    p.appendChild(sec);

    // Settings
    const set = el('section', 'lobby-sec');
    set.appendChild(el('div', 'label', 'Game'));
    const grid = el('div', 'settings');
    const row = (label: string, ctrl: HTMLElement) => {
      grid.append(el('span', 'set-label', label), ctrl);
    };
    // Map styles as in RoN: pick one, or let the seed choose.
    if (this.settings.mapType !== RANDOM_MAP && !MAP_STYLES.some((m) => m.id === this.settings.mapType)) this.settings.mapType = mapStyle(this.settings.mapType).id;
    const mapCell = el('div', 'map-pick');
    const mapSel = select([[RANDOM_MAP, 'Random map'], ...MAP_STYLES.map((m) => [m.id, m.name] as [string, string])], this.settings.mapType, (v) => { this.settings.mapType = v as MapType; this.render(); });
    const style = this.settings.mapType === RANDOM_MAP ? null : mapStyle(this.settings.mapType);
    const AMOUNT = ['scarce', 'uncommon', 'average', 'plenty'];
    mapCell.append(mapSel, el('div', 'map-blurb', style
      ? `${style.blurb}<span class="map-res">Timber ${AMOUNT[style.timber]} · Metal ${AMOUNT[style.metal]} · Oil ${AMOUNT[style.oil]} · Rare goods ${AMOUNT[style.rares]}${style.fish ? ` · Fish ${AMOUNT[style.fish]}` : ''}</span>`
      : 'One of the seventeen map styles, chosen when the game starts.'));
    row('Map', mapCell);
    row('Size', segmented([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], this.settings.mapSize, (v) => { this.settings.mapSize = v as MapSize; this.updatePreview(); }));
    row('Start', segmented([['normal', 'Normal'], ['high', 'High'], ['deathmatch', 'Deathmatch']], this.settings.startResources, (v) => { this.settings.startResources = v as StartResources; }));
    const ageSel = select(AGES.map((a, i) => [String(i), `${a.short} · ${a.name}`]), String(this.settings.startAge), (v) => { this.settings.startAge = Number(v); });
    row('Start age', ageSel);
    row('Map view', segmented([['normal', 'Fog of war'], ['explored', 'Explored'], ['revealed', 'Revealed']], this.settings.mapVisibility, (v) => { this.settings.mapVisibility = v as 'normal' | 'explored' | 'revealed'; }));
    row('Time limit', segmented([['0', 'None'], ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['90', '90 min']], String(this.settings.timeLimit), (v) => { this.settings.timeLimit = Number(v); }));
    const seedBox = el('div', 'seed');
    const seed = el('input', 'input') as HTMLInputElement;
    seed.value = String(this.settings.seed);
    seed.inputMode = 'numeric';
    seed.addEventListener('input', () => { this.settings.seed = Number(seed.value.replace(/\D/g, '')) || 1; this.updatePreview(); });
    seed.title = 'The number the map is built from: the same map style, size, players and seed always give the same map. Share it to replay a map you liked.';
    const dice = el('button', 'icon-btn', ICONS.patrol);
    dice.title = 'New random map';
    dice.addEventListener('click', () => { this.settings.seed = newSeed(); seed.value = String(this.settings.seed); this.updatePreview(); });
    seedBox.append(seed, dice);
    row('Seed', seedBox);
    const body = el('div', 'game-body');
    body.append(grid, this.preview.el);
    set.appendChild(body);
    p.appendChild(set);
    this.updatePreview();

    // Start
    const teams = new Set(this.slots.map((s) => s.team));
    const foot = el('div', 'lobby-foot');
    const msg = el('span', 'muted', teams.size < 2 ? 'Put at least one player on another team.' : `${this.slots.length} players · ${teams.size} teams`);
    const start = el('button', 'btn primary', '<span>Start game</span>') as HTMLButtonElement;
    start.disabled = teams.size < 2;
    start.addEventListener('click', () => {
      // The human always plays first (slot 0 is the local player).
      this.preview.dispose();
      const players: PlayerSetup[] = this.slots.map((s) => ({ nation: s.nation, color: s.color, team: s.team, ai: s.ai, difficulty: s.ai ? s.difficulty : undefined }));
      this.onStart({
        seed: this.settings.seed,
        mapType: this.settings.mapType,
        mapSize: this.settings.mapSize,
        startResources: this.settings.startResources,
        timeLimit: this.settings.timeLimit || undefined,
        startAge: this.settings.startAge || undefined,
        mapVisibility: this.settings.mapVisibility,
        players,
      });
    });
    foot.append(msg, start);
    p.appendChild(foot);
  }

  private nextColor(c: number): number {
    const used = new Set(this.slots.map((s) => s.color));
    for (let k = 1; k <= PLAYER_COLORS.length; k++) {
      const n = (c + k) % PLAYER_COLORS.length;
      if (!used.has(n)) return n;
    }
    return c;
  }

  // ------------------------------------------------------------ load

  private showLoad() {
    this.panel.className = 'menu-panel lobby';
    this.panel.innerHTML = '';
    const head = el('div', 'lobby-head');
    const back = el('button', 'btn ghost', `${ICONS.back}<span>Back</span>`);
    back.addEventListener('click', () => this.showHome());
    head.append(el('h2', 'lobby-title', 'Load game'), back);
    this.panel.appendChild(head);
    const list = el('div', 'saves');
    this.panel.appendChild(list);
    void this.saves().then((saves) => {
      if (!saves.length) { list.appendChild(el('div', 'muted', 'No saved games yet. Save from the in-game menu (F10); the game also autosaves every five minutes.')); return; }
      for (const m of saves) {
        const row = el('div', 'save-row');
        const when = new Date(m.savedAt).toLocaleString();
        row.innerHTML = `<div><div class="save-name"></div><div class="save-sub"></div></div>`;
        row.querySelector('.save-name')!.textContent = m.auto ? 'Autosave' : 'Saved game';
        row.querySelector('.save-sub')!.textContent = `${m.summary} · ${when}`;
        const load = el('button', 'btn primary small', '<span>Load</span>');
        load.addEventListener('click', () => this.onLoad(m.id));
        const del = el('button', 'icon-btn', ICONS.stop);
        del.title = 'Delete';
        del.addEventListener('click', async () => { await deleteSave(m.id); this.showLoad(); });
        const actions = el('div', 'save-actions');
        actions.append(load, del);
        row.appendChild(actions);
        list.appendChild(row);
      }
    });
  }

  // ------------------------------------------------------------ help

  private showHelp() {
    this.panel.className = 'menu-panel lobby';
    this.panel.innerHTML = '';
    const head = el('div', 'lobby-head');
    const back = el('button', 'btn ghost', `${ICONS.back}<span>Back</span>`);
    back.addEventListener('click', () => this.showHome());
    head.append(el('h2', 'lobby-title', 'How to play'), back);
    const rows: [string, string][] = [
      ['Select', 'Left-click, or drag a box. Double-click selects all of a kind on screen.'],
      ['Order', 'Right-click the ground to move, an enemy to attack, your building to work or repair.'],
      ['Commands', 'The grid at the bottom right mirrors Q W E R T / A S D F G / Z X C V B.'],
      ['Build', 'Select citizens, press B, pick a building, click to place. Shift places several.'],
      ['Economy', 'Farms, camps and mines never run out, but each resource has a gather cap. Commerce research raises it.'],
      ['Borders', 'Cities claim land. You can only build inside your borders; enemy land wears your army down.'],
      ['Ages', 'Advance at the Library. Each age unlocks upgrades, buildings and research.'],
      ['Win', 'Capture or raze every enemy city. Infantry and cavalry capture cities; siege razes them. With a time limit, the highest score wins.'],
      ['Wonders', 'Each wonder can stand only once in the world. It gives a lasting bonus and 500 score.'],
      ['Nukes', 'From the Information Age a missile silo fires nuclear missiles. Six launches and the world ends: everyone loses.'],
      ['Camera', 'Arrow keys or screen edges to pan, wheel to zoom, Home for your capital, Space for the selection.'],
      ['Groups', 'Ctrl+1–9 sets a group, 1–9 selects it (twice to jump), "." finds idle citizens.'],
    ];
    const list = el('div', 'help');
    for (const [k, v] of rows) {
      list.append(el('span', 'help-k', k), el('span', 'help-v', v));
    }
    this.panel.append(head, list);
  }
}

function newSeed(): number {
  return 1 + Math.floor(Math.random() * 999_999);
}

function select(options: (string[] | [string, string])[], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = el('select', 'input') as HTMLSelectElement;
  for (const [v, label] of options) {
    const o = el('option') as HTMLOptionElement;
    o.value = v;
    o.textContent = label;
    if (v === value) o.selected = true;
    s.appendChild(o);
  }
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function segmented(options: [string, string][], value: string, onChange: (v: string) => void): HTMLElement {
  const g = el('div', 'seg');
  for (const [v, label] of options) {
    const b = el('button', 'seg-btn' + (v === value ? ' on' : ''), label);
    b.addEventListener('click', () => {
      g.querySelectorAll('.seg-btn').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
      onChange(v);
    });
    g.appendChild(b);
  }
  return g;
}
