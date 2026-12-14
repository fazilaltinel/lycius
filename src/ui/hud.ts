import { cityGunPct, cityHp } from '../sim/world';
import { AGES } from '../data/ages';
import { canAfford, Cost, ENTITY_DEFS, EntityKind } from '../data/entities';
import { nationOf } from '../data/nations';
import { RESOURCE_LABEL, RESOURCES, ResourceBag, ResourceId } from '../data/resources';
import { PlayerSnap, QueueSnap } from '../protocol';
import { isTech, LIBRARY_LINES, lineTechId, MAX_LINE_LEVEL, TECHS } from '../data/tech';
import { RenderEnt } from '../render/entities';
import { ICONS, IconName } from './icons';
import { portrait } from './portraits';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

const fmt = (n: number) => (n >= 100000 ? `${Math.floor(n / 1000)}k` : n.toLocaleString('en-US'));

// Citizen buildings occupy six columns. The final Stop or Back key spans two.
/** Physical key order on the six-column construction page. */
export const BUILD_KEYS = Array.from('QWERTYASDFGHZXCVB');
/** Standard keyboard order for the five-column command panel. */
export const GRID_KEYS = ['Q', 'W', 'E', 'R', 'T', 'A', 'S', 'D', 'F', 'G', 'Z', 'X', 'C', 'V', 'B'];

export interface CommandButton {
  id: string;
  key: string;
  icon: IconName;
  title: string;
  desc: string;
  enabled: boolean;
  cost?: Cost;
  /** Seconds (build or train time). */
  time?: number;
  /** Small number in the corner, e.g. queued units. */
  badge?: number;
  /** Shown as switched on (the current formation, say). */
  on?: boolean;
}

export const KIND_ICON: Record<number, IconName> = {
  [EntityKind.City]: 'city',
  [EntityKind.Citizen]: 'citizen',
  [EntityKind.Scout]: 'scout',
  [EntityKind.SupplyWagon]: 'wagon',
  [EntityKind.Farm]: 'farm',
  [EntityKind.WoodCamp]: 'woodcamp',
  [EntityKind.Mine]: 'mine',
  [EntityKind.Barracks]: 'barracks',
  [EntityKind.Stable]: 'stable',
  [EntityKind.SiegeWorks]: 'siege',
  [EntityKind.Spearman]: 'spearman',
  [EntityKind.Bowman]: 'bowman',
  [EntityKind.Rider]: 'rider',
  [EntityKind.Catapult]: 'catapult',
  [EntityKind.Library]: 'library',
  [EntityKind.Market]: 'market',
  [EntityKind.Factory]: 'factory',
  [EntityKind.OilWell]: 'oilwell',
  [EntityKind.Dock]: 'dock',
  [EntityKind.Transport]: 'transport',
  [EntityKind.FishingBoat]: 'fishboat',
  [EntityKind.OilPlatform]: 'platform',
  [EntityKind.Airbase]: 'airbase',
  [EntityKind.MissileSilo]: 'silo',
  [EntityKind.Nuke]: 'nuke',
  [EntityKind.Rocket]: 'rocket',
  [EntityKind.JetFighter]: 'jet',
  [EntityKind.Biplane]: 'biplane',
  [EntityKind.StealthBomber]: 'stealth',
  [EntityKind.Bombard]: 'gun',
  [EntityKind.Cannon]: 'gun',
  [EntityKind.FieldGun]: 'gun',
  [EntityKind.Howitzer]: 'gun',
  [EntityKind.RocketArtillery]: 'gun',
  [EntityKind.ArmoredCar]: 'armored',
  [EntityKind.Fusilier]: 'soldier',
  [EntityKind.Rifleman]: 'soldier',
  [EntityKind.Infantry]: 'soldier',
  [EntityKind.AssaultInfantry]: 'soldier',
  [EntityKind.Musketeer]: 'soldier',
  [EntityKind.Grenadier]: 'support',
  [EntityKind.MachineGunner]: 'support',
  [EntityKind.AntiTank]: 'support',
  [EntityKind.MissileTeam]: 'support',
  [EntityKind.Ironclad]: 'cruiser',
  [EntityKind.Destroyer]: 'cruiser',
  [EntityKind.Cruiser]: 'cruiser',
  [EntityKind.Pyramids]: 'wonder',
  [EntityKind.GreatLibrary]: 'library',
  [EntityKind.LibertyStatue]: 'statue',
  [EntityKind.RoyalPalace]: 'palace',
  [EntityKind.SpaceProgram]: 'space',
  [EntityKind.GreatWall]: 'wall',
  [EntityKind.Colossus]: 'colossus',
  [EntityKind.ForbiddenCity]: 'pagoda',
  [EntityKind.AirDefenseGun]: 'airdef',
  [EntityKind.RadarAirDefense]: 'airdef',
  [EntityKind.SamSite]: 'airdef',
};

const LINE_ICON: Record<string, IconName> = { heavy: 'spearman', ranged: 'bowman', cavalry: 'rider', siege: 'catapult', armor: 'tank', naval: 'ship', fighter: 'plane', bomber: 'bomber', heli: 'heli', antiair: 'flak' };
const RESEARCH_ICON: Record<string, IconName> = { military: 'sword', civic: 'city', commerce: 'wealth', science: 'knowledge' };

/** Icon for an entity kind or a research id. */
export function iconFor(id: number): IconName {
  if (isTech(id)) {
    const t = TECHS[id];
    if (t.type === 'age') return 'age';
    if (t.type === 'line') return RESEARCH_ICON[t.line!];
    if (t.type === 'shield') return 'shield';
    return iconFor(t.to!);
  }
  const d = ENTITY_DEFS[id];
  return KIND_ICON[id] ?? (d?.line ? LINE_ICON[d.line] : 'alert');
}

export interface EconomyView {
  res: ResourceBag;
  rates: ResourceBag;
  rawRates: ResourceBag;
  caps: Partial<Record<ResourceId, number>>;
}

const costHtml = (cost: Cost, res?: ResourceBag) =>
  Object.entries(cost)
    .map(([k, v]) => {
      const short = res && res[k as ResourceId] < (v as number);
      return `<span class="cost ${short ? 'short' : ''}" data-r="${k}">${ICONS[k as ResourceId]}<span class="num">${v}</span></span>`;
    })
    .join('');

const SHORT_NAMES: Partial<Record<IconName, string>> = {
  woodcamp: 'Wood camp', wonder: 'Wonders', rally: 'Rally point', platform: 'Platform',
  formLine: 'Line', formBox: 'Box', formColumn: 'Column',
};

/** Short command captions, keeping full names in tooltips and accessible labels. */
export function commandLabel(b: CommandButton): string {
  if (b.id.startsWith('tech:')) {
    const tech = TECHS[Number(b.id.slice(5))];
    if (tech.type === 'line') return tech.line! + ' ' + tech.level;
    if (tech.type === 'upgrade') return ENTITY_DEFS[tech.to!].name;
    if (tech.type === 'age') return tech.name;
    return 'Shield';
  }
  if (b.id.startsWith('buy:') || b.id.startsWith('sell:')) return b.title.replace(' 100 ', ' ');
  if (b.icon === 'airdef') return 'Air defence';
  if (b.id.startsWith('place:') && ENTITY_DEFS[Number(b.id.slice(6))]?.wonder) return b.title;
  return SHORT_NAMES[b.icon] ?? b.title.replace(/^(Train|Build) /, '');
}

/** Quantities still needed for the command at the current prices. */
export function missingResources(cost: Cost, res: ResourceBag): string {
  const needs: string[] = [];
  for (const r of RESOURCES) {
    const missing = Math.ceil((cost[r] ?? 0) - res[r]);
    if (missing > 0) needs.push(`${missing} ${RESOURCE_LABEL[r].toLowerCase()}`);
  }
  return needs.join(', ');
}

/** Snapshot-driven command and selection panels. */
export class Hud {
  private resEls = new Map<ResourceId, HTMLElement>();
  private ageRoman: HTMLElement;
  private ageName: HTMLElement;
  private clock: HTMLElement;
  private popEl: HTMLElement;
  private scoreEl: HTMLElement;
  private peaceEl: HTMLElement;
  private capitalEl: HTMLElement;
  private doomEl: HTMLElement;
  private bottom: HTMLElement;
  private portrait: HTMLElement;
  private portraitKey = '';
  private queueBar?: HTMLElement;
  private queueLabel?: HTMLElement;
  private queueProgress = -1;
  onSelectKind: (kind: number) => void = () => {};
  private selBody: HTMLElement;
  private cmdGrid: HTMLElement;
  private tooltip: HTMLElement;
  private feedEl: HTMLElement;
  private hint: HTMLElement;
  /** Both the height of the expanded panel and the side length of the minimap. */
  readonly panelHeight: number;
  readonly minimapHost: HTMLElement;
  readonly selbox: HTMLElement;
  readonly debug: HTMLElement;
  private idleBtn: HTMLButtonElement;
  private groupButtons: HTMLButtonElement[] = [];
  private orderHint: HTMLElement;
  onGroup: (n: number) => void = () => {};
  onDisarm: () => void = () => {};
  onIdle: () => void = () => {};
  private ttTimer = 0;
  private tipKey = '';
  private ttTarget: HTMLElement | null = null;
  private cmdLatest = new Map<string, CommandButton>();
  private ttContent: (() => { title: string; key: string; desc: string; cost?: Cost; time?: number }) | null = null;
  private lastSelKey = '';
  private lastCmdKey = '';
  private buttons: CommandButton[] = [];
  private econ: EconomyView | null = null;
  onCommand: (id: string) => void = () => {};
  onCancelTrain: (building: number, index: number) => void = () => {};
  onMenu: () => void = () => {};
  /** Every player's age (cities' strength depends on it). */
  playerAges: number[] = [];
  /** The top bar's score: opens the teams panel. */
  onTeams: () => void = () => {};

  constructor(root: HTMLElement) {
    // --- top bar
    const top = el('div', 'topbar');
    const brand = el('div', 'brand-cell', '<img src="/brand/lycius-horizontal.svg" alt="Lycius" />');
    top.appendChild(brand);
    const list = el('div', 'res-list');
    for (const r of RESOURCES) {
      const box = el('div', 'res');
      box.dataset.r = r;
      box.innerHTML = `${ICONS[r]}<span class="num">0</span><span class="rate"></span>`;
      this.attachTooltip(box, () => ({ title: RESOURCE_LABEL[r], key: '', desc: this.resourceTip(r) }));
      list.appendChild(box);
      this.resEls.set(r, box);
    }
    top.appendChild(list);
    top.appendChild(el('div', 'spacer'));
    const age = el('div', 'age');
    this.ageRoman = el('span', 'roman', 'I');
    this.ageName = el('span', 'name', AGES[0].name);
    age.append(this.ageRoman, this.ageName);
    top.appendChild(age);
    top.appendChild(el('div', 'spacer'));
    const pop = el('div', 'stat');
    pop.innerHTML = ICONS.pop;
    this.popEl = el('span', 'num', '0');
    pop.appendChild(this.popEl);
    this.attachTooltip(pop, () => ({ title: 'Population', key: '', desc: 'Units you control. The cap rises with Military research.' }));
    // The score opens the teams panel: who is with whom, and everyone's score.
    const score = el('button', 'stat stat-btn') as HTMLButtonElement;
    score.setAttribute('aria-label', 'Score and teams');
    score.addEventListener('click', () => {
      // The tooltip would cover the panel it opens.
      clearTimeout(this.ttTimer);
      this.ttTarget = null;
      this.tooltip.classList.remove('show');
      this.onTeams();
    });
    score.innerHTML = ICONS.trophy;
    this.scoreEl = el('span', 'num', '0');
    score.appendChild(this.scoreEl);
    this.attachTooltip(score, () => ({ title: 'Score', key: '', desc: 'Units, buildings, cities, wonders, ages, research and victories in battle. Decides the game when a time limit runs out. Click for teams, scores, trade pacts and supplies.' }));
    this.doomEl = el('div', 'stat doom');
    this.doomEl.innerHTML = `${ICONS.nuke}<span class="num"></span>`;
    this.doomEl.style.display = 'none';
    this.attachTooltip(this.doomEl, () => ({ title: 'Doomsday clock', key: '', desc: 'Every nuclear launch moves the clock toward midnight. At midnight the world ends and everyone loses.' }));
    const clk = el('div', 'stat');
    clk.innerHTML = ICONS.clock;
    this.clock = el('span', 'num', '00:00');
    clk.appendChild(this.clock);
    this.capitalEl = el('div', 'stat capital-lost');
    this.capitalEl.innerHTML = `${ICONS.city}<span class="num"></span>`;
    this.capitalEl.style.display = 'none';
    this.attachTooltip(this.capitalEl, () => ({ title: 'Capital lost', key: '', desc: 'Retake your capital before time runs out, or your nation falls and your cities pass to its captor.' }));
    this.peaceEl = el('div', 'stat peace');
    this.peaceEl.innerHTML = `${ICONS.shield}<span class="num"></span>`;
    this.peaceEl.style.display = 'none';
    this.attachTooltip(this.peaceEl, () => ({ title: 'No attacks', key: '', desc: 'Time left before anyone can attack. Until then units cannot fight enemies and missiles cannot be launched. Attrition in enemy land still applies.' }));
    const menu = el('button', 'tb-btn tb-icon', ICONS.menu);
    menu.title = 'Menu (F10)';
    menu.setAttribute('aria-label', 'Menu');
    menu.addEventListener('click', () => this.onMenu());
    top.append(this.capitalEl, this.peaceEl, this.doomEl, score, pop, clk, menu);
    root.appendChild(top);

    // --- bottom HUD
    const bottom = this.bottom = el('div', 'bottom');
    this.minimapHost = el('div', 'minimap');
    const sel = el('div', 'selection');
    this.portrait = el('div', 'sel-portrait');
    this.selBody = el('div', 'sel-body');
    sel.append(this.portrait, this.selBody);
    this.cmdGrid = el('div', 'commands');
    bottom.append(this.minimapHost, sel, this.cmdGrid);
    root.appendChild(bottom);
    this.panelHeight = bottom.offsetHeight;
    for (const b of [top, bottom]) b.addEventListener('contextmenu', (e) => e.preventDefault());

    this.tooltip = el('div', 'tooltip');
    this.feedEl = el('div', 'feed');
    this.selbox = el('div', 'selbox');
    this.debug = el('div', 'debug');
    this.hint = el('div', 'place-hint');
    this.idleBtn = el('button', 'idle-btn', `${ICONS.citizen}<span class="num">0</span><kbd>.</kbd>`) as HTMLButtonElement;
    this.idleBtn.setAttribute('aria-label', 'Select next idle citizen');
    this.idleBtn.addEventListener('click', () => this.onIdle());
    this.attachTooltip(this.idleBtn, () => ({ title: 'Idle citizens', key: '.', desc: 'Citizens with nothing to do. Click to select the next one.' }));
    const groups = el('div', 'control-groups');
    for (let n = 1; n <= 9; n++) {
      const button = el('button', 'group-btn', `<kbd>${n}</kbd><span class="num"></span>`);
      button.hidden = true;
      button.title = `Select group ${n}. Double-click to centre.`;
      button.setAttribute('aria-keyshortcuts', String(n));
      button.addEventListener('click', () => this.onGroup(n));
      this.groupButtons.push(button);
      groups.appendChild(button);
    }
    this.orderHint = el('button', 'order-hint');
    this.orderHint.hidden = true;
    this.orderHint.addEventListener('click', () => this.onDisarm());
    root.append(this.tooltip, this.feedEl, this.selbox, this.debug, this.hint, this.idleBtn, groups, this.orderHint);

    this.setSelection([], null);
    this.setCommands([]);
  }

  setEconomy(econ: EconomyView, visible: ResourceId[]) {
    this.econ = econ;
    for (const r of RESOURCES) {
      const box = this.resEls.get(r)!;
      box.style.display = visible.includes(r) ? '' : 'none';
      const num = box.querySelector('.num')!;
      const txt = fmt(Math.floor(econ.res[r]));
      if (num.textContent !== txt) num.textContent = txt;
      const rate = box.querySelector('.rate')!;
      const rt = econ.rates[r] ? `+${econ.rates[r]}` : '';
      if (rate.textContent !== rt) rate.textContent = rt;
      const cap = (econ.caps as Record<string, number>)[r];
      const capped = cap !== undefined && econ.rawRates[r] > cap;
      if (capped !== box.classList.contains('capped')) box.classList.toggle('capped', capped);
    }
    // Live-refresh an open tooltip (costs turn red/white as resources change).
    if (this.ttTarget && this.ttContent && this.tooltip.classList.contains('show')) this.renderTooltip();
    this.refreshAffordability();
  }

  private resourceTip(r: ResourceId): string {
    const base = resourceHint(r);
    const e = this.econ;
    if (!e) return base;
    const cap = (e.caps as Record<string, number>)[r];
    if (cap === undefined) return base;
    const lines = [`Gathering ${e.rawRates[r]}/min · cap ${cap}/min.`];
    if (e.rawRates[r] > cap) lines.push('Over the cap: extra workers are wasted until Commerce research raises it.');
    return `${lines.join(' ')} ${base}`;
  }

  setAge(age: number) {
    if (this.ageRoman.title === AGES[age].name) return;
    this.ageRoman.textContent = AGES[age].short;
    this.ageName.textContent = AGES[age].name;
    this.ageRoman.title = AGES[age].name;
  }

  setScore(n: number) {
    const t = n.toLocaleString('en-US');
    if (this.scoreEl.textContent !== t) this.scoreEl.textContent = t;
  }

  /** Seconds left to retake the captured capital (0 hides it). */
  setCapitalLost(secondsLeft: number) {
    this.capitalEl.style.display = secondsLeft > 0 ? '' : 'none';
    if (secondsLeft <= 0) return;
    const t = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}`;
    const num = this.capitalEl.querySelector('.num')!;
    if (num.textContent !== t) num.textContent = t;
  }

  /** Seconds left of the no-attack period (0 hides it). */
  setPeace(secondsLeft: number) {
    this.peaceEl.style.display = secondsLeft > 0 ? '' : 'none';
    if (secondsLeft <= 0) return;
    const s = Math.ceil(secondsLeft);
    const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const num = this.peaceEl.querySelector('.num')!;
    if (num.textContent !== t) num.textContent = t;
  }

  setDoomsday(count: number, limit: number, show: boolean) {
    this.doomEl.style.display = show ? '' : 'none';
    const t = `${count} / ${limit}`;
    const num = this.doomEl.querySelector('.num')!;
    if (num.textContent !== t) num.textContent = t;
  }

  /** Elapsed time, or time left when there is a limit. */
  setClock(seconds: number, limitMinutes = 0) {
    const shown = limitMinutes ? Math.max(0, limitMinutes * 60 - seconds) : seconds;
    const m = Math.floor(shown / 60);
    const s = Math.floor(shown % 60);
    const txt = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${limitMinutes ? ' left' : ''}`;
    this.clock.parentElement!.classList.toggle('capped', !!limitMinutes && shown < 120);
    if (this.clock.textContent !== txt) this.clock.textContent = txt;
  }

  setIdle(n: number) {
    this.idleBtn.classList.toggle('show', n > 0);
    const t = String(n);
    const num = this.idleBtn.querySelector('.num')!;
    if (num.textContent !== t) num.textContent = t;
  }

  /** Keep group counts visible across selections, including casualties. */
  setGroup(n: number, count: number, active: boolean) {
    const button = this.groupButtons[n - 1];
    if (button.hidden !== !count) button.hidden = !count;
    if (button.lastElementChild!.textContent !== String(count)) {
      button.lastElementChild!.textContent = String(count);
      button.setAttribute('aria-label', `Group ${n}, ${count} selected on recall`);
    }
    if (button.getAttribute('aria-pressed') !== String(active)) button.setAttribute('aria-pressed', String(active));
  }

  setPopulation(n: number, cap?: number) {
    const t = cap ? `${n} / ${cap}` : String(n);
    this.popEl.parentElement!.classList.toggle('capped', cap !== undefined && n >= cap);
    if (this.popEl.textContent !== t) this.popEl.textContent = t;
  }

  /** Name and nation of a city, when the selected entity is one. */
  cityInfo: (id: number) => { name: string; capital: boolean; nation: string } | undefined = () => undefined;

  /** Keep the active cancel button mounted while production advances. */
  private updateProgress(progress: number) {
    if (this.queueProgress === progress) return;
    this.queueProgress = progress;
    if (this.queueBar) this.queueBar.style.width = `${progress / 10}%`;
    if (this.queueLabel) this.queueLabel.textContent = `${Math.floor(progress / 10)}%`;
  }

  setSelection(ents: RenderEnt[], queue: QueueSnap | null, library?: PlayerSnap) {
    const first = ents[0];
    this.bottom.classList.toggle('empty', !first);
    if (!first) {
      this.lastSelKey = '';
      return;
    }
    const age = this.playerAges[first.owner] ?? 0;
    const def = ENTITY_DEFS[first.kind];
    const group = ents.length > 1;
    const city = !group && first.kind === EntityKind.City ? this.cityInfo(first.id) : undefined;
    const portraitKey = [first.owner, first.kind, age, ents.length, city?.name, city?.capital, city?.nation, def.building && first.build < 1000].join(':');
    if (portraitKey !== this.portraitKey) {
      this.portraitKey = portraitKey;
      const box = el('div', 'icon-box', portrait(first.kind, first.owner, age, iconFor(first.kind), group));
      const title = el('div', 'sel-title');
      title.textContent = group ? `${ents.length} selected` : city?.name ?? def.name;
      const category = def.building ? 'Building' : def.air ? 'Aircraft' : def.naval ? 'Ship' : 'Unit';
      const sub = group ? 'Group' : def.building && first.build < 1000 ? 'Under construction'
        : city ? `${city.capital ? 'Capital' : 'City'} · ${nationOf(city.nation).name}` : `${category} · ${AGES[age].short}`;
      this.portrait.replaceChildren(box, title, el('div', 'sel-sub', sub));
    }

    const key = group ? ents.map(e => `${e.kind}:${e.hp}:${e.maxHp}`).join(',')
      : [first.id, portraitKey, first.hp, first.maxHp, first.build, first.aux, first.task, first.attacking,
        first.landed, first.assim, queue?.kinds.join('.'), library && LIBRARY_LINES.map(l => library.levels[l]).join('.'),
        library?.researching.join('.')].join('|');
    if (key === this.lastSelKey) {
      if (queue) this.updateProgress(queue.progress);
      return;
    }
    this.lastSelKey = key;
    this.queueProgress = -1;
    this.queueLabel = this.queueBar = undefined;
    this.selBody.replaceChildren();
    if (group) {
      const counts = new Map<number, { count: number; hp: number; max: number }>();
      for (const e of ents) {
        const total = counts.get(e.kind) ?? { count: 0, hp: 0, max: 0 };
        total.count++;
        total.hp += e.hp;
        total.max += e.maxHp || ENTITY_DEFS[e.kind].hp;
        counts.set(e.kind, total);
      }
      const grid = el('div', 'sel-grid');
      for (const [kind, total] of counts) {
        const name = ENTITY_DEFS[kind].name;
        const btn = el('button', 'sel-unit', `${ICONS[iconFor(kind)]}<span class="num">${total.count}</span><span>${name}</span>
          <span class="hp"><i style="width:${100 * total.hp / total.max}%"></i></span>`);
        btn.title = `Select only ${name} · ${total.hp} / ${total.max} HP`;
        btn.addEventListener('click', () => this.onSelectKind(kind));
        grid.appendChild(btn);
      }
      this.selBody.append(el('div', 'label', 'Select by type'), grid);
      return;
    }

    const hpPct = Math.max(0, Math.min(100, (first.hp / (first.maxHp || def.hp)) * 100));
    const top = el('div', 'sel-row');
    top.appendChild(el('div', 'hpbar', `<i style="width:${hpPct}%"></i>`));
    this.selBody.appendChild(top);
    const stats = el('div', 'stats');
    const stat = (label: string, value: string) => {
      const w = el('div');
      w.append(el('div', 'label', label), el('div', 'num', value));
      stats.appendChild(w);
    };
    stat('Hit points', `${first.hp.toLocaleString('en-US')} / ${(first.maxHp || def.hp).toLocaleString('en-US')}`);
    if (first.assim > 0) { const s = Math.ceil(first.assim / 10); stat('Assimilating', `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`); }
    if (def.building && first.build < 1000) stat('Built', `${Math.floor(first.build / 10)}%`);
    if (def.gather && first.build >= 1000) {
      stat('Workers', `${first.aux} / ${def.gather.slots}`);
      stat(RESOURCE_LABEL[def.gather.resource], `+${first.aux * def.gather.rate}/min`);
    }
    if (def.attack) {
      // A city's guns grow with its owner's age; a capital's hit twice as hard.
      let dmg = def.attack.damage;
      if (first.kind === EntityKind.City) {
        const age = this.playerAges[first.owner] ?? 0;
        dmg = Math.floor((dmg * cityGunPct(age, first.maxHp > cityHp(def.hp, age, false))) / 100);
      }
      stat('Attack', `${dmg}${def.attack.range >= 1 ? ` · range ${def.attack.range}` : ''}`);
    }
    if (!def.building) stat('Speed', def.speed.toFixed(1));
    if (def.builder) stat('Task', first.task === 1 ? 'Building' : first.task === 2 ? 'Gathering' : 'Idle');
    if (!def.building && first.attacking) stat('Status', 'Fighting');
    if (def.capacity) stat('Cargo', `${first.aux} / ${def.capacity}`);
    if (def.air && def.fuel) stat('Fuel', first.landed ? `${Math.floor(first.build / 10)}% · refuelling` : `${Math.floor(first.build / 10)}%`);
    stat('Sight', String(def.sight));
    this.selBody.appendChild(stats);

    if (library) {
      const lines = el('div', 'research');
      for (const line of LIBRARY_LINES) {
        const level = library.levels[line];
        const next = lineTechId(line, level + 1);
        const busy = library.researching.includes(next);
        const track = el('div', 'track', `<span>${line}</span><b>${level}/${MAX_LINE_LEVEL}</b>`);
        const ticks = el('div', 'ticks');
        for (let i = 0; i < MAX_LINE_LEVEL; i++) {
          ticks.appendChild(el('i', i < level ? 'done' : busy && i === level ? 'active' : ''));
        }
        track.appendChild(ticks);
        track.title = level === MAX_LINE_LEVEL ? 'Complete' : `${busy ? 'Researching' : 'Next'} · ${TECHS[next].name}`;
        lines.appendChild(track);
      }
      this.selBody.appendChild(lines);
    }

    if (def.building && first.build < 1000) {
      const pb = el('div', 'progress', `<i style="width:${first.build / 10}%"></i>`);
      this.selBody.appendChild(pb);
    }

    if (queue && queue.kinds.length) {
      const row = el('div', 'queue');
      const current = queue.kinds[0];
      const name = isTech(current) ? TECHS[current].name : ENTITY_DEFS[current].name;
      this.queueLabel = el('b', 'num');
      row.append(el('span', 'queue-name', name), this.queueLabel);
      queue.kinds.forEach((k, i) => {
        const item = el('button', 'q-item', `${ICONS[iconFor(k)]}${i === 0 ? `<span class="q-bar"><i style="width:${queue.progress / 10}%"></i></span>` : ''}`);
        if (i === 0) this.queueBar = item.querySelector('i')!;
        item.setAttribute('aria-label', 'Cancel ' + (isTech(k) ? TECHS[k].name : ENTITY_DEFS[k].name));
        item.addEventListener('click', () => this.onCancelTrain(queue.building, i));
        this.attachTooltip(item, () => ({ title: isTech(k) ? TECHS[k].name : ENTITY_DEFS[k].name, key: '', desc: 'Click to cancel and refund.' }));
        row.appendChild(item);
      });
      this.selBody.appendChild(row);
      this.updateProgress(queue.progress);
    } else if (!library) {
      const desc = el('div', 'sel-desc', def.desc);
      this.selBody.appendChild(desc);
    }
  }

  setCommands(buttons: CommandButton[], armed?: string) {
    // Tooltips read the latest version of their button (prices and costs change while hovering).
    this.cmdLatest = new Map(buttons.map((b) => [b.id, b]));
    const key = buttons.map((b) => `${b.id}:${b.key}:${b.title}:${b.enabled}:${b.badge ?? ''}:${b.on ? 1 : 0}`).join('|') + '#' + (armed ?? '');
    this.buttons = buttons;
    if (key === this.lastCmdKey) return;
    this.lastCmdKey = key;
    const pending = armed && this.cmdLatest.get(armed);
    this.orderHint.hidden = !pending;
    if (pending) {
      this.orderHint.innerHTML = `${ICONS[pending.icon]}<span></span><kbd>Esc</kbd> Cancel`;
      this.orderHint.querySelector('span')!.textContent = pending.title;
    }
    this.cmdGrid.replaceChildren();
    this.bottom.classList.toggle('no-commands', !buttons.length);
    const building = buttons.some(b => b.id === 'wonders-menu');
    const columns = building ? 6 : 5;
    this.cmdGrid.classList.toggle('construction', building);
    for (const [i, gk] of (building ? BUILD_KEYS : GRID_KEYS).entries()) {
      const b = buttons.find((x) => x.key === gk);
      if (!b) continue;
      const active = armed === b.id || b.on;
      const btn = el('button', active ? 'cmd armed' : 'cmd');
      btn.style.gridArea = `${Math.floor(i / columns) + 1} / ${1 + i % columns}`;
      if (building && gk === 'B') btn.style.gridColumn = '5 / -1';
      btn.dataset.id = b.id;
      btn.innerHTML = `<kbd>${gk}</kbd>${ICONS[b.icon]}${b.badge ? `<span class="badge num">${b.badge}</span>` : ''}`;
      const caption = el('span', 'caption');
      caption.textContent = commandLabel(b);
      btn.appendChild(caption);
      const tech = b.id.startsWith('tech:') ? TECHS[Number(b.id.slice(5))] : undefined;
      if (tech?.type === 'upgrade') {
        btn.appendChild(el('span', 'rank', ICONS.upgrade));
      } else if (tech?.type === 'age') {
        btn.classList.add('advance');
        btn.style.gridColumn = '1 / -1';
        btn.appendChild(el('span', 'duration num', `${ICONS.clock}${b.time}s`));
      } else if (tech?.type === 'line' || tech?.type === 'shield') {
        btn.classList.add('study');
        btn.style.gridRow = '2 / 4';
        btn.appendChild(el('span', 'study-name', b.title));
      }
      btn.setAttribute('aria-label', b.title);
      btn.setAttribute('aria-keyshortcuts', gk);
      btn.setAttribute('aria-disabled', String(!b.enabled));
      if (b.on !== undefined) btn.setAttribute('aria-pressed', String(b.on));
      btn.addEventListener('click', () => b.enabled && this.onCommand(b.id));
      this.attachTooltip(btn, () => this.cmdLatest.get(b.id) ?? b);
      this.cmdGrid.appendChild(btn);
    }
    this.refreshAffordability();
  }

  private refreshAffordability() {
    if (!this.econ) return;
    for (const b of this.buttons) {
      if (!b.cost) continue;
      const btn = this.cmdGrid.querySelector<HTMLElement>(`[data-id="${b.id}"]`);
      if (!btn) continue;
      const short = !canAfford(this.econ.res, b.cost);
      if (short !== btn.classList.contains('short')) btn.classList.toggle('short', short);
    }
  }

  /** Returns true if the key matched a command button. */
  handleKey(key: string): boolean {
    const b = this.buttons.find((x) => x.key === key.toUpperCase());
    if (!b || !b.enabled) return false;
    this.onCommand(b.id);
    return true;
  }

  /** Placement feedback next to the cursor. */
  placeHint(text: string | null, x = 0, y = 0, ok = true) {
    if (!text) { this.hint.classList.remove('show'); return; }
    if (this.hint.textContent !== text) this.hint.textContent = text;
    this.hint.classList.toggle('bad', !ok);
    const flip = x > window.innerWidth - 300;
    this.hint.style.left = `${x + (flip ? -18 : 18)}px`;
    this.hint.style.transform = flip ? 'translateX(-100%)' : '';
    this.hint.style.top = `${y > window.innerHeight - 70 ? y - 46 : y + 14}px`;
    this.hint.classList.add('show');
  }

  feed(text: string, level: 'info' | 'warn' | 'danger' = 'info', onClick?: () => void) {
    const item = el('div', 'feed-item' + (level === 'info' ? '' : ` ${level}`), `${ICONS.alert}<span></span>`);
    item.querySelector('span')!.textContent = text;
    if (onClick) item.addEventListener('click', onClick);
    this.feedEl.prepend(item);
    while (this.feedEl.children.length > 5) this.feedEl.lastElementChild!.remove();
    setTimeout(() => item.classList.add('out'), 7000);
    setTimeout(() => item.remove(), 7500);
  }

  private renderTooltip() {
    const c = this.ttContent!();
    const target = this.ttTarget!;
    if (!target.isConnected) { this.hideTooltip(); return; }
    const needs = c.cost && this.econ ? missingResources(c.cost, this.econ.res) : '';
    const meta = [
      c.cost && Object.keys(c.cost).length ? `<div class="tt-cost">${costHtml(c.cost, this.econ?.res)}${c.time ? `<span class="cost">${ICONS.clock}<span class="num">${c.time}s</span></span>` : ''}</div>` : '',
      needs ? `<div class="tt-needed">Still needed · ${needs}</div>` : '',
    ].join('');
    const key = c.title + c.desc + c.key + meta;
    if (this.tipKey === key) return;
    this.tipKey = key;
    this.tooltip.innerHTML = `<div class="tt-head"><span class="tt-title"></span>${c.key ? `<kbd class="label">${c.key}</kbd>` : ''}</div>${meta}<div class="tt-desc"></div>`;
    this.tooltip.querySelector('.tt-title')!.textContent = c.title;
    this.tooltip.querySelector('.tt-desc')!.textContent = c.desc;
    const r = target.getBoundingClientRect();
    const tw = this.tooltip.offsetWidth;
    const left = Math.min(window.innerWidth - tw - 8, Math.max(8, r.left));
    this.tooltip.style.left = `${left}px`;
    const th = this.tooltip.offsetHeight;
    this.tooltip.style.top = r.top > window.innerHeight / 2 ? `${r.top - th - 6}px` : `${r.bottom + 6}px`;
  }

  private attachTooltip(target: HTMLElement, content: () => { title: string; key: string; desc: string; cost?: Cost; time?: number }) {
    const show = () => {
      clearTimeout(this.ttTimer);
      this.ttTimer = window.setTimeout(() => {
        this.tipKey = '';
        this.ttTarget = target;
        this.ttContent = content;
        this.tooltip.classList.add('show');
        this.renderTooltip();
      }, 240);
    };
    target.addEventListener('mouseenter', show);
    target.addEventListener('mouseleave', () => this.hideTooltip());
    target.addEventListener('focus', () => { if (target.matches(':focus-visible')) show(); });
    target.addEventListener('blur', () => this.hideTooltip());
  }

  private hideTooltip() {
    clearTimeout(this.ttTimer);
    this.ttTarget = null;
    this.ttContent = null;
    this.tooltip.classList.remove('show');
  }
}

function resourceHint(r: ResourceId): string {
  switch (r) {
    case 'food': return 'Farms around your cities. Never runs out.';
    case 'timber': return "Woodcutter's camps at forests. Used for buildings and ships.";
    case 'metal': return 'Mines on ore deposits. Used for soldiers and armor.';
    case 'wealth': return 'Markets, caravans and rare resources. Used for advanced units and research.';
    case 'knowledge': return 'Scholars at libraries and universities. Used for research and age advances.';
    case 'oil': return 'Oil wells from the Industrial Age. Fuels armor, aircraft and the modern navy.';
  }
}
