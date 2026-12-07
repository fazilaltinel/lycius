import { cityGunPct, cityHp } from '../sim/world';
import { AGES } from '../data/ages';
import { canAfford, Cost, ENTITY_DEFS, EntityKind } from '../data/entities';
import { nationOf } from '../data/nations';
import { RESOURCE_LABEL, RESOURCES, ResourceBag, ResourceId } from '../data/resources';
import { QueueSnap } from '../protocol';
import { isTech, TECHS } from '../data/tech';
import { RenderEnt } from '../render/entities';
import { ICONS, IconName } from './icons';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

const fmt = (n: number) => (n >= 100000 ? `${Math.floor(n / 1000)}k` : n.toLocaleString('en-US'));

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
  [EntityKind.Library]: 'knowledge',
  [EntityKind.Market]: 'wealth',
  [EntityKind.Factory]: 'factory',
  [EntityKind.OilWell]: 'oil',
  [EntityKind.Dock]: 'dock',
  [EntityKind.Transport]: 'transport',
  [EntityKind.FishingBoat]: 'fishboat',
  [EntityKind.OilPlatform]: 'platform',
  [EntityKind.Airbase]: 'airbase',
  [EntityKind.MissileSilo]: 'silo',
  [EntityKind.Nuke]: 'nuke',
  [EntityKind.Rocket]: 'rocket',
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
    return LINE_ICON[t.unitLine!];
  }
  const d = ENTITY_DEFS[id];
  if (d?.wonder) return 'wonder';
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
  private portrait: HTMLElement;
  private selBody: HTMLElement;
  private cmdGrid: HTMLElement;
  private tooltip: HTMLElement;
  private feedEl: HTMLElement;
  private hint: HTMLElement;
  readonly minimapHost: HTMLElement;
  readonly selbox: HTMLElement;
  readonly debug: HTMLElement;
  private idleBtn: HTMLButtonElement;
  onIdle: () => void = () => {};
  private ttTimer = 0;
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
    const brand = el('div', 'brand-cell', '<img src="/brand/lycius-mark.svg" alt="" /><span class="brand-name">LYCIUS<em>.io</em></span>');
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
    this.attachTooltip(score, () => ({ title: 'Score', key: '', desc: 'Units, buildings, cities, wonders, ages, research and victories in battle. Decides the game when a time limit runs out. Click to see the teams and every player\'s score.' }));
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
    const bottom = el('div', 'bottom');
    this.minimapHost = el('div', 'minimap');
    const sel = el('div', 'selection');
    this.portrait = el('div', 'sel-portrait');
    this.selBody = el('div', 'sel-body');
    sel.append(this.portrait, this.selBody);
    this.cmdGrid = el('div', 'commands');
    bottom.append(this.minimapHost, sel, this.cmdGrid);
    root.appendChild(bottom);
    for (const b of [top, bottom]) b.addEventListener('contextmenu', (e) => e.preventDefault());

    this.tooltip = el('div', 'tooltip');
    this.feedEl = el('div', 'feed');
    this.selbox = el('div', 'selbox');
    this.debug = el('div', 'debug');
    this.hint = el('div', 'place-hint');
    this.idleBtn = el('button', 'idle-btn', `${ICONS.citizen}<span class="num">0</span><kbd>.</kbd>`) as HTMLButtonElement;
    this.idleBtn.addEventListener('click', () => this.onIdle());
    this.attachTooltip(this.idleBtn, () => ({ title: 'Idle citizens', key: '.', desc: 'Citizens with nothing to do. Click to select the next one.' }));
    root.append(this.tooltip, this.feedEl, this.selbox, this.debug, this.hint, this.idleBtn);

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

  setPopulation(n: number, cap?: number) {
    const t = cap ? `${n} / ${cap}` : String(n);
    this.popEl.parentElement!.classList.toggle('capped', cap !== undefined && n >= cap);
    if (this.popEl.textContent !== t) this.popEl.textContent = t;
  }

  /** Name and nation of a city, when the selected entity is one. */
  cityInfo: (id: number) => { name: string; capital: boolean; nation: string } | undefined = () => undefined;

  setSelection(ents: RenderEnt[], queue: QueueSnap | null) {
    const key = ents.map((e) => `${e.id}:${e.hp}:${e.build}:${e.aux}`).join(',') + '|' + (queue ? `${queue.kinds.join('.')}:${queue.progress}` : '');
    if (key === this.lastSelKey) return;
    this.lastSelKey = key;
    this.portrait.innerHTML = '';
    this.selBody.innerHTML = '';
    if (ents.length === 0) {
      this.portrait.style.visibility = 'hidden';
      this.selBody.appendChild(el('div', 'empty-sel', 'Nothing selected'));
      return;
    }
    this.portrait.style.visibility = '';
    const first = ents[0];
    const def = ENTITY_DEFS[first.kind];
    const counts = new Map<number, number>();
    ents.forEach((e) => counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1));
    const box = el('div', 'icon-box', ICONS[iconFor(first.kind)]);
    const title = el('div');
    const sub = ents.length === 1
      ? def.building ? (first.build < 1000 ? 'Under construction' : 'Building') : 'Unit'
      : [...counts].map(([k, n]) => `${n} ${ENTITY_DEFS[k].name}`).join(' · ');
    const city = ents.length === 1 && first.kind === EntityKind.City ? this.cityInfo(first.id) : undefined;
    title.append(
      el('div', 'sel-title', city ? city.name : ents.length === 1 ? def.name : `${ents.length} selected`),
      el('div', 'sel-sub', city ? `${city.capital ? 'Capital' : 'City'} · ${nationOf(city.nation).name}${first.build < 1000 ? ' · under construction' : ''}` : sub),
    );
    (title.lastChild as HTMLElement).title = city ? '' : sub;
    this.portrait.append(box, title);

    if (ents.length > 1) {
      const grid = el('div', 'sel-grid');
      for (const e of ents.slice(0, 36)) {
        const d = ENTITY_DEFS[e.kind];
        grid.appendChild(el('div', 'sel-unit', `${ICONS[iconFor(e.kind)]}<span class="hp"><i style="width:${(e.hp / (e.maxHp || d.hp)) * 100}%"></i></span>`));
      }
      this.selBody.appendChild(grid);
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

    if (def.building && first.build < 1000) {
      const pb = el('div', 'progress', `<i style="width:${first.build / 10}%"></i>`);
      this.selBody.appendChild(pb);
    }

    if (queue && queue.kinds.length) {
      const row = el('div', 'queue');
      queue.kinds.forEach((k, i) => {
        const item = el('button', 'q-item', `${ICONS[iconFor(k)]}${i === 0 ? `<span class="q-bar"><i style="width:${queue.progress / 10}%"></i></span>` : ''}`);
        item.addEventListener('click', () => this.onCancelTrain(queue.building, i));
        this.attachTooltip(item, () => ({ title: isTech(k) ? TECHS[k].name : ENTITY_DEFS[k].name, key: '', desc: 'Click to cancel and refund.' }));
        row.appendChild(item);
      });
      this.selBody.appendChild(row);
    } else {
      const desc = el('div', 'sel-desc', def.desc);
      this.selBody.appendChild(desc);
    }
  }

  setCommands(buttons: CommandButton[], armed?: string) {
    // Tooltips read the latest version of their button (prices and costs change while hovering).
    this.cmdLatest = new Map(buttons.map((b) => [b.id, b]));
    const key = buttons.map((b) => `${b.id}:${b.enabled}:${b.badge ?? ''}:${b.on ? 1 : 0}`).join('|') + '#' + (armed ?? '');
    this.buttons = buttons;
    if (key === this.lastCmdKey) return;
    this.lastCmdKey = key;
    this.cmdGrid.innerHTML = '';
    for (const gk of GRID_KEYS) {
      const b = buttons.find((x) => x.key === gk);
      const btn = el('button', 'cmd' + (b ? '' : ' empty') + (b && (armed === b.id || b.on) ? ' armed' : ''));
      if (b) {
        btn.dataset.id = b.id;
        btn.innerHTML = `<kbd>${gk}</kbd>${ICONS[b.icon]}${b.badge ? `<span class="badge num">${b.badge}</span>` : ''}`;
        btn.disabled = !b.enabled;
        btn.addEventListener('click', () => b.enabled && this.onCommand(b.id));
        this.attachTooltip(btn, () => { const c = this.cmdLatest.get(b.id) ?? b; return { title: c.title, key: gk, desc: c.desc, cost: c.cost, time: c.time }; });
      }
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
    this.hint.style.left = `${x + 18}px`;
    this.hint.style.top = `${y + 14}px`;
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
    const meta = [
      c.cost && Object.keys(c.cost).length ? `<div class="tt-cost">${costHtml(c.cost, this.econ?.res)}${c.time ? `<span class="cost">${ICONS.clock}<span class="num">${c.time}s</span></span>` : ''}</div>` : '',
    ].join('');
    this.tooltip.innerHTML = `<div class="tt-head"><span class="tt-title"></span>${c.key ? `<kbd class="label">${c.key}</kbd>` : ''}</div>${meta}<div class="tt-desc"></div>`;
    this.tooltip.querySelector('.tt-title')!.textContent = c.title;
    this.tooltip.querySelector('.tt-desc')!.textContent = c.desc;
    const r = target.getBoundingClientRect();
    const tw = 260;
    const left = Math.min(window.innerWidth - tw - 8, Math.max(8, r.left));
    this.tooltip.style.left = `${left}px`;
    const th = this.tooltip.offsetHeight;
    this.tooltip.style.top = r.top > window.innerHeight / 2 ? `${r.top - th - 6}px` : `${r.bottom + 6}px`;
  }

  private attachTooltip(target: HTMLElement, content: () => { title: string; key: string; desc: string; cost?: Cost; time?: number }) {
    target.addEventListener('mouseenter', () => {
      clearTimeout(this.ttTimer);
      this.ttTimer = window.setTimeout(() => {
        this.ttTarget = target;
        this.ttContent = content;
        this.tooltip.classList.add('show');
        this.renderTooltip();
      }, 300);
    });
    target.addEventListener('mouseleave', () => {
      clearTimeout(this.ttTimer);
      this.ttTarget = null;
      this.tooltip.classList.remove('show');
    });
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
