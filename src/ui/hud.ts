import { AGES } from '../data/ages';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { RESOURCE_LABEL, RESOURCES, ResourceBag, ResourceId } from '../data/resources';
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
}

const KIND_ICON: Record<number, IconName> = {
  [EntityKind.City]: 'city',
  [EntityKind.Citizen]: 'citizen',
  [EntityKind.Scout]: 'scout',
};

const KIND_DESC: Record<number, string> = {
  [EntityKind.City]: 'Seat of your territory. Trains citizens and projects your national border.',
  [EntityKind.Citizen]: 'Builds structures and gathers food, timber and metal.',
  [EntityKind.Scout]: 'Fast rider with long sight. Reveals the map and spots rare resources.',
};

export class Hud {
  private resEls = new Map<ResourceId, HTMLElement>();
  private ageRoman: HTMLElement;
  private ageName: HTMLElement;
  private clock: HTMLElement;
  private popEl: HTMLElement;
  private portrait: HTMLElement;
  private selBody: HTMLElement;
  private cmdGrid: HTMLElement;
  private tooltip: HTMLElement;
  private feedEl: HTMLElement;
  readonly minimapHost: HTMLElement;
  readonly selbox: HTMLElement;
  readonly debug: HTMLElement;
  private ttTimer = 0;
  private lastSelKey = '';
  private buttons: CommandButton[] = [];
  onCommand: (id: string) => void = () => {};
  onMenu: () => void = () => {};

  constructor(root: HTMLElement) {
    // --- top bar
    const top = el('div', 'topbar');
    const list = el('div', 'res-list');
    for (const r of RESOURCES) {
      const box = el('div', 'res');
      box.dataset.r = r;
      box.innerHTML = `${ICONS[r]}<span class="num">0</span><span class="rate"></span>`;
      this.attachTooltip(box, () => ({ title: RESOURCE_LABEL[r], key: '', desc: resourceHint(r) }));
      list.appendChild(box);
      this.resEls.set(r, box);
    }
    top.appendChild(list);
    top.appendChild(el('div', 'spacer'));
    const age = el('div', 'age');
    this.ageRoman = el('span', 'roman', 'I');
    this.ageName = el('span', 'name', AGES[0].name);
    age.append(el('span', 'label', 'Age'), this.ageRoman, this.ageName);
    top.appendChild(age);
    top.appendChild(el('div', 'spacer'));
    const pop = el('div', 'stat');
    pop.innerHTML = ICONS.pop;
    this.popEl = el('span', 'num', '0');
    pop.appendChild(this.popEl);
    this.attachTooltip(pop, () => ({ title: 'Population', key: '', desc: 'Units you control. The cap rises with Military research.' }));
    const clk = el('div', 'stat');
    clk.innerHTML = ICONS.clock;
    this.clock = el('span', 'num', '00:00');
    clk.appendChild(this.clock);
    const menu = el('button', 'tb-btn', `${ICONS.menu}<span>Menu</span><kbd>F10</kbd>`);
    menu.addEventListener('click', () => this.onMenu());
    top.append(pop, clk, menu);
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
    root.append(this.tooltip, this.feedEl, this.selbox, this.debug);

    this.setSelection([]);
    this.setCommands([]);
  }

  setResources(res: ResourceBag, visible: ResourceId[]) {
    for (const r of RESOURCES) {
      const box = this.resEls.get(r)!;
      box.style.display = visible.includes(r) ? '' : 'none';
      const num = box.querySelector('.num')!;
      const txt = fmt(Math.floor(res[r]));
      if (num.textContent !== txt) num.textContent = txt;
    }
  }

  setAge(age: number) {
    this.ageRoman.textContent = AGES[age].short;
    this.ageName.textContent = AGES[age].name;
  }

  setClock(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    this.clock.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  setPopulation(n: number) {
    this.popEl.textContent = String(n);
  }

  setSelection(ents: RenderEnt[]) {
    const key = ents.map((e) => `${e.id}:${e.hp}`).join(',');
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
    const box = el('div', 'icon-box', ICONS[KIND_ICON[first.kind]]);
    const title = el('div');
    title.append(
      el('div', 'sel-title', ents.length === 1 ? def.name : `${ents.length} units`),
      el('div', 'sel-sub', ents.length === 1 ? (def.building ? 'Building' : 'Unit') : [...counts].map(([k, n]) => `${n} ${ENTITY_DEFS[k].name}`).join(' · ')),
    );
    this.portrait.append(box, title);

    if (ents.length === 1) {
      const hpPct = Math.max(0, Math.min(100, (first.hp / def.hp) * 100));
      const stats = el('div', 'stats');
      const stat = (label: string, value: string) => {
        const w = el('div');
        w.append(el('div', 'label', label), el('div', 'num', value));
        stats.appendChild(w);
      };
      stat('Hit points', `${first.hp} / ${def.hp}`);
      if (!def.building) stat('Speed', def.speed.toFixed(1));
      stat('Sight', String(def.sight));
      if (def.building) stat('Footprint', `${def.footprint}×${def.footprint}`);
      const hp = el('div', 'hpbar', `<i style="width:${hpPct}%"></i>`);
      const desc = el('div', 'sel-sub', KIND_DESC[first.kind] ?? '');
      desc.style.maxWidth = '420px';
      desc.style.fontSize = '12px';
      desc.style.lineHeight = '1.45';
      this.selBody.append(hp, stats, desc);
    } else {
      const grid = el('div', 'sel-grid');
      for (const e of ents.slice(0, 36)) {
        const d = ENTITY_DEFS[e.kind];
        const u = el('div', 'sel-unit', `${ICONS[KIND_ICON[e.kind]]}<span class="hp"><i style="width:${(e.hp / d.hp) * 100}%"></i></span>`);
        grid.appendChild(u);
      }
      this.selBody.appendChild(grid);
    }
  }

  setCommands(buttons: CommandButton[], armed?: string) {
    this.buttons = buttons;
    this.cmdGrid.innerHTML = '';
    for (const key of GRID_KEYS) {
      const b = buttons.find((x) => x.key === key);
      const btn = el('button', 'cmd' + (b ? '' : ' empty') + (b && armed === b.id ? ' armed' : ''));
      if (b) {
        btn.innerHTML = `<kbd>${key}</kbd>${ICONS[b.icon]}`;
        btn.disabled = !b.enabled;
        btn.addEventListener('click', () => b.enabled && this.onCommand(b.id));
        this.attachTooltip(btn, () => ({ title: b.title, key, desc: b.enabled ? b.desc : `${b.desc} Unlocks in a later milestone.` }));
      }
      this.cmdGrid.appendChild(btn);
    }
  }

  /** Returns true if the key matched a command button. */
  handleKey(key: string): boolean {
    const b = this.buttons.find((x) => x.key === key.toUpperCase());
    if (!b || !b.enabled) return false;
    this.onCommand(b.id);
    return true;
  }

  feed(text: string, level: 'info' | 'warn' | 'danger' = 'info', onClick?: () => void) {
    const item = el('div', 'feed-item' + (level === 'info' ? '' : ` ${level}`), `${ICONS[level === 'info' ? 'alert' : 'alert']}<span></span>`);
    item.querySelector('span')!.textContent = text;
    if (onClick) item.addEventListener('click', onClick);
    this.feedEl.prepend(item);
    while (this.feedEl.children.length > 5) this.feedEl.lastElementChild!.remove();
    setTimeout(() => item.classList.add('out'), 7000);
    setTimeout(() => item.remove(), 7500);
  }

  private attachTooltip(target: HTMLElement, content: () => { title: string; key: string; desc: string }) {
    target.addEventListener('mouseenter', () => {
      clearTimeout(this.ttTimer);
      this.ttTimer = window.setTimeout(() => {
        const c = content();
        this.tooltip.innerHTML = `<div class="tt-head"><span class="tt-title"></span>${c.key ? `<kbd class="label">${c.key}</kbd>` : ''}</div><div class="tt-desc"></div>`;
        this.tooltip.querySelector('.tt-title')!.textContent = c.title;
        this.tooltip.querySelector('.tt-desc')!.textContent = c.desc;
        const r = target.getBoundingClientRect();
        const tw = 260;
        let left = Math.min(window.innerWidth - tw - 8, Math.max(8, r.left));
        this.tooltip.style.left = `${left}px`;
        this.tooltip.classList.add('show');
        const th = this.tooltip.offsetHeight;
        this.tooltip.style.top = r.top > window.innerHeight / 2 ? `${r.top - th - 6}px` : `${r.bottom + 6}px`;
      }, 300);
    });
    target.addEventListener('mouseleave', () => {
      clearTimeout(this.ttTimer);
      this.tooltip.classList.remove('show');
    });
  }
}

function resourceHint(r: ResourceId): string {
  switch (r) {
    case 'food': return 'Farms around your cities. Never runs out; the gather rate is capped by Commerce research.';
    case 'timber': return 'Woodcutters at forests. Used for buildings and ships.';
    case 'metal': return 'Mines on ore deposits. Used for soldiers and armor.';
    case 'wealth': return 'Markets, caravans and rare resources. Used for advanced units and research.';
    case 'knowledge': return 'Scholars at libraries and universities. Used for research and age advances.';
    case 'oil': return 'Oil wells from the Industrial Age. Fuels armor, aircraft and the modern navy.';
  }
}
