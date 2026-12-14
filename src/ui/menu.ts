import { NATIONS, nationId, nationOf } from '../data/nations';
import { flagSvg } from './flags';
import { OBJECTIVES, Objective } from '../data/treaties';
import { AGES } from '../data/ages';
import { NATION_BONUS } from '../data/bonuses';
import { showProfile } from './profile';
import { openSettings } from './settings';
import { openCredits } from './credits';
import { continueSave, deleteSave, SaveMeta } from '../net/saves';
import { PLAYER_COLORS } from '../data/players';
import { MapPreview } from './mappreview';
import { StartResources } from '../data/resources';
import { MapSize, MapType } from '../data/terrain';
import { MAP_STYLES, mapStyle, RANDOM_MAP } from '../data/maps';
import { Difficulty, GameSetup, PlayerSetup } from '../sim/world';
import { ICONS, IconName } from './icons';
import { el, segmented, select } from './controls';
import { eliminationPick, MultiplayerScreen, PEACE_OPTIONS } from './mplobby';
import { loadSeat } from '../net/seat';




/** What starting an online game hands the game: see MultiplayerScreen. */
type OnlineStart = ConstructorParameters<typeof MultiplayerScreen>[2] extends (s: GameSetup, n: infer N) => void ? N : never;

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
    objective: 'off' as Objective,
    timeLimit: 0,
    startAge: 0,
    /** Nuclear weapons allowed from this minute (-1 never, 0 from the start). */
    nukesAfter: 20,
    /** How a nation falls: its capital (standard, sudden death) or its last city. */
    elimination: 'standard' as 'standard' | 'sudden' | 'cities',
    /** No attacks for this many minutes from the start (0 = none). */
    peaceMinutes: 0,
    mapVisibility: 'normal' as 'normal' | 'explored' | 'revealed',
    seed: newSeed(),
  };

  constructor(
    parent: HTMLElement,
    private onStart: (setup: GameSetup) => void,
    private onLoad: (id: string, watch?: boolean) => void = () => {},
    private saves: () => Promise<SaveMeta[]> = async () => [],
    private onOnline: (setup: GameSetup, net: OnlineStart) => void = () => {},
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
    const item = (icon: IconName, label: string, sub: string, onClick?: () => void) => {
      const b = el('button', 'menu-item', ICONS[icon]);
      b.appendChild(el('span', 'mi-label', label));
      const detail = el('span', 'mi-sub');
      detail.textContent = sub;
      b.appendChild(detail);
      if (onClick) b.addEventListener('click', onClick);
      nav.appendChild(b);
      return b;
    };
    const cont = item('clock', 'Continue', '');
    cont.style.display = 'none';
    void this.saves().then((list) => {
      const latest = continueSave(list);
      if (!latest) return;
      cont.style.display = '';
      cont.querySelector('.mi-sub')!.textContent = latest.summary;
      cont.addEventListener('click', () => this.onLoad(latest.id));
    });
    item('sword', 'Skirmish', 'Play against the computer', () => this.showSkirmish()).classList.add('featured');
    item('knowledge', 'Guided match', 'Learn by playing against an easy rival', () => this.onStart({
      seed: 42, mapType: 'anatolian-plateau', mapSize: 'small', startResources: 'high', guided: true,
      peaceMinutes: 10, elimination: 'standard', players: [
        { nation: 'tauria', color: 0, team: 1, ai: false },
        { nation: 'kutaria', color: 2, team: 2, ai: true, difficulty: 'easy' },
      ],
    }));
    item('archive', 'Load game', 'Saved and autosaved games', () => this.showLoad());
    const seat = loadSeat();
    item('pop', 'Multiplayer', seat ? `Your game ${seat.code} may still be running` : 'Play online with friends', () => new MultiplayerScreen(this.panel, () => this.showHome(), this.onOnline));
    item('trophy', 'Player profile', 'Name and recent matches', () => showProfile(this.panel, () => this.showHome()));
    item('knowledge', 'How to play', 'Controls and the basics', () => this.showHelp());
    item('settings', 'Settings', 'Audio, camera and graphics', () => openSettings(document.getElementById('ui')!));
    item('trophy', 'Credits', 'Art, licences and privacy', () => openCredits(document.getElementById('ui')!));
    // The source, one click away (the game is open source).
    const source = el('a', 'menu-source', `${ICONS.github}<span>Contribute on GitHub</span>`) as HTMLAnchorElement;
    source.href = 'https://github.com/fazilaltinel/lycius';
    source.target = '_blank';
    source.rel = 'noopener';
    this.panel.append(logo, tag, nav, source);
  }

  // ------------------------------------------------------------ skirmish lobby

  private showSkirmish() {
    this.panel.className = 'menu-panel lobby setup';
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
      const sw = el('button', 'swatch');
      sw.setAttribute('aria-label', 'Change player colour');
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
      pick.setAttribute('aria-label', 'Nation');
      pick.title = `${nationOf(s.nation).title}: ${NATION_BONUS[nationId(s.nation)].text}`;
      pick.addEventListener('change', () => this.render());
      nation.innerHTML = flagSvg(s.nation);
      nation.appendChild(pick);
      const team = select([1, 2, 3, 4].map((t) => [String(t), `Team ${t}`]), String(s.team), (v) => { s.team = Number(v); this.updatePreview(); });
      team.setAttribute('aria-label', 'Team');
      const diff = s.ai
        ? select([['easy', 'Easy'], ['moderate', 'Moderate'], ['hard', 'Hard'], ['tough', 'Tough']], s.difficulty, (v) => { s.difficulty = v as Difficulty; })
        : el('span', 'muted', '—');
      if (s.ai) diff.setAttribute('aria-label', 'Difficulty');
      const rm = el('button', 'icon-btn', ICONS.close);
      rm.title = `Remove computer ${i}`;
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
      (ctrl.querySelector('select') ?? ctrl).setAttribute('aria-label', label);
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
    row('No attacks', segmented(PEACE_OPTIONS, String(this.settings.peaceMinutes), (v) => { this.settings.peaceMinutes = Number(v); }));
    row('Elimination', eliminationPick(this.settings.elimination, (v) => { this.settings.elimination = v as 'standard' | 'sudden' | 'cities'; }));
    row('Nuclear weapons', segmented([['20', 'After 20 min'], ['40', 'After 40 min'], ['0', 'Anytime'], ['-1', 'Off']], String(this.settings.nukesAfter), (v) => { this.settings.nukesAfter = Number(v); }));
    row('Extra victory', segmented(OBJECTIVES, this.settings.objective, (v) => { this.settings.objective = v as Objective; }));
    row('Time limit', segmented([['0', 'None'], ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['90', '90 min']], String(this.settings.timeLimit), (v) => { this.settings.timeLimit = Number(v); }));
    set.appendChild(grid);
    const preview = el('section', 'lobby-sec terrain-preview');
    preview.append(el('div', 'label', 'Map preview'), this.preview.el);
    p.append(set, preview);
    this.updatePreview();

    // Start
    const foot = el('div', 'lobby-foot');
    // Only a reason the game cannot start is worth saying here.
    const msg = el('span', 'note');
    const start = el('button', 'btn primary', '<span>Start game</span>') as HTMLButtonElement;
    const checkTeams = () => {
      start.disabled = new Set(this.slots.map((s) => s.team)).size < 2;
      msg.textContent = start.disabled ? 'Put at least one player on another team.' : '';
    };
    table.addEventListener('change', checkTeams);
    checkTeams();
    start.addEventListener('click', () => {
      // The human always plays first (slot 0 is the local player).
      this.preview.dispose();
      const players: PlayerSetup[] = this.slots.map((s) => ({ nation: s.nation, color: s.color, team: s.team, ai: s.ai, difficulty: s.ai ? s.difficulty : undefined }));
      this.onStart({
        seed: this.settings.seed,
        mapType: this.settings.mapType,
        mapSize: this.settings.mapSize,
        startResources: this.settings.startResources,
        objective: this.settings.objective,
        timeLimit: this.settings.timeLimit || undefined,
        nukesAfter: this.settings.nukesAfter,
        elimination: this.settings.elimination,
        peaceMinutes: this.settings.peaceMinutes || undefined,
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
        row.querySelector('.save-name')!.textContent = m.replay ? 'Last match' : m.auto ? 'Autosave' : 'Saved game';
        row.querySelector('.save-sub')!.textContent = `${m.summary} · ${when}`;
        const load = el('button', 'btn primary small', '<span>Load</span>');
        load.addEventListener('click', () => this.onLoad(m.id));
        const del = el('button', 'icon-btn', ICONS.stop);
        del.title = 'Delete';
        del.addEventListener('click', async () => { await deleteSave(m.id); this.showLoad(); });
        const actions = el('div', 'save-actions');
        const watch = el('button', 'btn small', 'Watch replay');
        watch.onclick = () => this.onLoad(m.id, true);
        actions.append(watch);
        if (!m.replay) actions.append(load);
        actions.append(del);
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
      ['Build', 'Select a citizen. The top row covers the economy and research, the middle row trains units. Q selects a farm, W a wood camp and E a mine. Shift places several.'],
      ['Economy', 'Farms, camps and mines never run out, but each resource has a gather cap. Commerce research raises it. Build mines on the blue-grey ore rocks. Rare resources pay you while they lie inside your borders; ruins give a bonus to the first unit that reaches them.'],
      ['Borders', 'Cities claim land. You can only build inside your borders. Enemy land wears down units that move or fight in it (attrition); a supply wagon from the Siege works keeps your units near it safe.'],
      ['Ages', 'Advance at the Library. Each age unlocks upgrades, buildings and research.'],
      ['Teams', 'Click your score at the top to see who is on your team, who you are fighting, and everyone\'s score.'],
      ['Trade pacts', 'Click your score to offer a pact. Both nations earn wealth when both have a market. Rival armies can still attack. You can also send supplies to teammates.'],
      ['Extra victory', 'Choose an optional goal before starting. Hold two wonders or a majority of rare sites with your team for two minutes. Check progress under your score.'],
      ['Cities', 'Cities grow tougher with each age, and your capital has two and a half times a city\'s health and double the firepower. A captured city takes 2:13 to join its new nation: until then it has no borders, guns or training, but it cannot be taken back.'],
      ['Market', 'Buy and sell food, timber, metal and oil for wealth, 100 at a time. Prices are shared: buying raises them for everyone, selling lowers them, and they drift back over time. No trading under a nuclear embargo.'],
      ['Win', 'Take enemy capitals. With the Capital rule (the default), a nation whose capital is captured has 3:00 to retake it or it falls, and its cities pass to the captor; with Sudden death it falls at once; with All cities, every city must be taken or razed. Infantry and cavalry capture cities; siege razes them, but never a capital. With a time limit, the highest score wins.'],
      ['Upgrades', 'Below a unit, double chevrons show the next upgrade. Research it to improve every unit of that kind.'],
      ['Wonders', 'Press X with a citizen selected. Each wonder gives a lasting bonus and 500 score. Air defence (C) and the missile silo (V) are on the main build panel.'],
      ['Nukes', 'From the Modern Age a missile silo builds rockets and nuclear missiles. Too many nuclear launches and the world ends: everyone loses.'],
      ['Online', 'Multiplayer: create a game and share its code, or join a friend\'s. The host picks the settings; the game starts when everyone is ready.'],
      ['Chat', 'Send messages in the lobby or press Enter during play. Everyone in the room can read them. A spectating host watches the full map and cannot issue orders.'],
      ['Replays', 'Open Load game to watch a save or the latest completed match. F10 pauses playback and changes speed. The top right button cycles through nations.'],
      ['Formations', 'Select two or more land soldiers. Choose line (Z), box (X), column (C), wedge (B) or loose (V). Formations move at the slowest member’s pace.'],
      ['Camera', 'Arrow keys or screen edges to pan, wheel to zoom, Home for your capital, Space for the selection.'],
      ['Groups', 'Ctrl+1–9 sets a group. Shift+1–9 adds the selection. Press its number or click the group to recall it, twice to centre.'],
      ['Waypoints', 'Shift and right-click to add a move on the ground or minimap. Esc cancels targeting or goes back.'],
      ['Shortcuts', 'Press . for an idle citizen or J for the last attack alert. Red rings mark recent alerts on the minimap.'],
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

