import { ArmorClass, COUNTERS, ENTITY_DEFS, EntityDef, EntityKind as K } from '../data/entities';
import type { PlayerSnap } from '../protocol';
import type { RenderEnt } from '../render/entities';
import { el } from './controls';

const classes: ArmorClass[] = ['infantry', 'ranged', 'cavalry', 'siege', 'armor', 'naval', 'air', 'building'];
const targets = { ranged: 'archers', siege: 'siege units', naval: 'ships', air: 'aircraft', building: 'buildings', armor: 'armour', infantry: 'infantry', cavalry: 'cavalry', citizen: 'citizens' };
const tips = new Map<EntityDef, string>();

/** Name the strongest damage bonus from the combat table, including unit overrides. */
export function counterTip(d: EntityDef): string {
  if (!d.attack) return '';
  const cached = tips.get(d);
  if (cached !== undefined) return cached;
  let best = 100, tip = '';
  for (const kind of classes) {
    const pct = d.bonus?.[kind] ?? COUNTERS[d.armor]?.[kind] ?? 100;
    if (pct > best) {
      best = pct;
      tip = ` +${pct - 100}% damage against ${targets[kind]}.`;
    }
  }
  tips.set(d, tip);
  return tip;
}

const steps: [K, string, string][] = [
  [K.Citizen, 'Select a citizen', 'Click a citizen near your capital. Their building commands appear at the bottom right.'],
  [K.Citizen, 'Grow food', 'Choose Farm (Q), then click a clear green site near your city. The builder can stay to work there.'],
  [K.City, 'Expand the workforce', 'Select the city and train a citizen. Right-click a workplace with a citizen selected to assign them.'],
  [K.Citizen, 'Build a library', 'Select a citizen, choose Library (Y) and place it inside your border. Scholars here produce knowledge.'],
  [K.Library, 'Invest in research', 'Select the library. Try Writing to build faster and reduce research costs, or advance to the next age.'],
  [K.Citizen, 'Defend the city', 'Have a citizen build Barracks (A) inside your territory. Keep the approaches to the city clear.'],
  [K.Barracks, 'Train a soldier', 'Select the barracks. Spearmen counter cavalry. Bowmen deal extra damage to infantry. Train either one.'],
  [K.City, 'Take command', 'Scout the map and grow your army. Drag to select soldiers and use W to advance while fighting. Capture the rival capital and hold it for three minutes.'],
];

/** A dismissible lesson driven only by the local player's selections and snapshots. */
export class Guide {
  private root = el('aside', 'lesson');
  private title = el('strong');
  private body = el('div');
  private skip = el('button', 'btn ghost small', 'Skip');
  private focus = el('button', 'btn small', 'Find');
  private step = 0;
  private initialCitizens?: number;
  private target?: RenderEnt;

  constructor(parent: HTMLElement, select: (e: RenderEnt) => void) {
    this.root.setAttribute('aria-live', 'polite');
    const close = el('button', 'btn ghost small', 'End guide');
    close.onclick = () => this.root.remove();
    this.skip.onclick = () => this.next();
    this.focus.onclick = () => { if (this.target) select(this.target); };
    const actions = el('div', 'lesson-actions');
    actions.append(this.focus, this.skip, close);
    this.root.append(this.title, this.body, actions);
    parent.append(this.root);
    this.paint();
  }

  private paint() {
    const [kind, title, detail] = steps[this.step];
    this.title.textContent = `${this.step + 1} / ${steps.length}  ·  ${title}`;
    this.body.textContent = detail;
    this.focus.textContent = `Find ${ENTITY_DEFS[kind].name.toLowerCase()}`;
    this.skip.hidden = this.step === steps.length - 1;
    this.target = undefined;
    this.focus.disabled = true;
  }

  private next() {
    if (this.step + 1 < steps.length) { this.step++; this.paint(); }
  }

  update(me: PlayerSnap, local: number, ents: Map<number, RenderEnt>, selected: Set<number>) {
    if (!this.root.isConnected) return;
    if (me.defeated) { this.root.remove(); return; }
    const [kind] = steps[this.step];
    let done = false, citizens = 0;
    this.target = undefined;
    for (const e of ents.values()) {
      if (e.owner !== local) continue;
      if (e.kind === K.Citizen) citizens++;
      if (e.kind === kind && (!this.target || (this.target.working && !e.working))) this.target = e;
      if (this.step === 0 && selected.has(e.id) && e.kind === K.Citizen) done = true;
      if (e.build >= 1000 && ((this.step === 1 && e.kind === K.Farm) || (this.step === 3 && e.kind === K.Library)
        || (this.step === 5 && e.kind === K.Barracks))) done = true;
      const d = ENTITY_DEFS[e.kind];
      if (this.step === 6 && !d.building && d.attack && e.kind !== K.Scout && e.kind !== K.Citizen) done = true;
    }
    this.focus.disabled = !this.target;
    this.initialCitizens ??= citizens;
    if (done || (this.step === 2 && citizens > this.initialCitizens) || (this.step === 4 && me.techs.length > 0)) this.next();
  }
}
