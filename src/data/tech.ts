import { Cost, ENTITY_DEFS, EntityKind, UnitLine } from './entities';
import { AGES } from './ages';
import { MISSILE_SHIELD } from './missiles';

/**
 * Research. Ids live above entity kinds so a building's queue can hold both:
 *   1000 + n            advance to age n
 *   2000 + line*10 + L  library line level L (1-based)
 *   3000 + kind         upgrade a unit line to `kind`
 */
export const TECH_BASE = 1000;

export type LibraryLine = 'military' | 'civic' | 'commerce' | 'science';
export const LIBRARY_LINES: LibraryLine[] = ['military', 'civic', 'commerce', 'science'];
export const MAX_LINE_LEVEL = 7;

export interface TechDef {
  id: number;
  name: string;
  desc: string;
  cost: Cost;
  /** Seconds. */
  time: number;
  /** Minimum age to start it. */
  age: number;
  /** Building kind that researches it. */
  at: EntityKind;
  type: 'age' | 'line' | 'upgrade' | 'shield';
  line?: LibraryLine;
  level?: number;
  unitLine?: UnitLine;
  from?: EntityKind;
  to?: EntityKind;
}

export const isTech = (id: number) => id >= TECH_BASE;

const LINE_INFO: Record<LibraryLine, { names: string[]; effect: (lvl: number) => string }> = {
  military: {
    names: ['Militia', 'Conscription', 'Standing army', 'Professional army', 'Mass levy', 'Total war', 'Global command'],
    effect: () => `+${POP_PER_MILITARY} population cap.`,
  },
  civic: {
    names: ['Chiefdom', 'City-state', 'Kingdom', 'Nation', 'Republic', 'Federation', 'Union'],
    effect: (lvl) => `+1 city limit, +1 border radius for every city.${lvl % 2 === 0 ? ' Attrition in your land doubles.' : ''}`,
  },
  commerce: {
    names: ['Barter', 'Coinage', 'Guilds', 'Banking', 'Trade companies', 'Free market', 'Global markets'],
    effect: () => `Gather caps rise: +${CAP_STEP.food} food and timber, +${CAP_STEP.metal} metal, +${CAP_STEP.wealth} wealth and knowledge per minute.`,
  },
  science: {
    names: ['Writing', 'Philosophy', 'Mathematics', 'Printing', 'Scientific method', 'Electricity', 'Computing'],
    effect: () => `Research ${SCIENCE_DISCOUNT_PCT}% cheaper, citizens build ${SCIENCE_BUILD_PCT}% faster.`,
  },
};

export const POP_BASE = 60;
export const POP_PER_MILITARY = 30;
export const CAP_STEP = { food: 80, timber: 80, metal: 60, wealth: 40, knowledge: 40, oil: 60 } as const;
export const BASE_CAPS = { food: 240, timber: 240, metal: 180, wealth: 120, knowledge: 120, oil: 180 } as const;
export const SCIENCE_DISCOUNT_PCT = 8;
export const SCIENCE_BUILD_PCT = 10;

/** Cost to advance into age n (1..7). */
const AGE_COST: Cost[] = [
  {},
  { food: 400, timber: 300, knowledge: 100 },
  { food: 800, timber: 600, metal: 300, wealth: 150, knowledge: 300 },
  { food: 1400, timber: 1100, metal: 600, wealth: 400, knowledge: 600 },
  { food: 2200, timber: 1600, metal: 1000, wealth: 800, knowledge: 1000 },
  { food: 3200, timber: 2400, metal: 1600, wealth: 1200, knowledge: 1600 },
  { food: 4500, timber: 3400, metal: 2400, wealth: 1800, knowledge: 2400 },
  { food: 6000, timber: 4500, metal: 3400, wealth: 2600, knowledge: 3400 },
];

export function scaleCost(base: Cost, pct: number): Cost {
  return scaleBy(base, pct / 100);
}

function scaleBy(base: Cost, k: number): Cost {
  const out: Cost = {};
  for (const [r, v] of Object.entries(base)) (out as Record<string, number>)[r] = Math.round(((v as number) * k) / 5) * 5;
  return out;
}

function build(): Record<number, TechDef> {
  const t: Record<number, TechDef> = {};
  for (let n = 1; n < AGES.length; n++) {
    t[TECH_BASE + n] = {
      id: TECH_BASE + n, type: 'age', name: `Advance to the ${AGES[n].name}`,
      desc: `Unlocks the next tier of units, buildings and research.`,
      cost: AGE_COST[n], time: 40 + n * 6, age: n - 1, at: EntityKind.Library,
    };
  }
  LIBRARY_LINES.forEach((line, li) => {
    for (let lvl = 1; lvl <= MAX_LINE_LEVEL; lvl++) {
      const id = 2000 + li * 10 + lvl;
      const base: Cost = line === 'military' ? { food: 120, metal: 80, knowledge: 40 }
        : line === 'civic' ? { food: 120, wealth: 60, knowledge: 60 }
        : line === 'commerce' ? { timber: 120, wealth: 60, knowledge: 40 }
        : { food: 80, timber: 60, knowledge: 80 };
      t[id] = {
        id, type: 'line', line, level: lvl,
        name: `${LINE_INFO[line].names[lvl - 1]}`,
        desc: `${line[0].toUpperCase() + line.slice(1)} ${lvl}. ${LINE_INFO[line].effect(lvl)}`,
        cost: scaleBy(base, 1 + (lvl - 1) * 0.8), time: 20 + lvl * 5, age: lvl - 1, at: EntityKind.Library,
      };
    }
  });
  for (const def of Object.values(ENTITY_DEFS)) {
    if (!def.line || !def.tier) continue;
    const prev = Object.values(ENTITY_DEFS).find((d) => d.line === def.line && d.tier === def.tier! - 1)!;
    const at = Object.values(ENTITY_DEFS).find((d) => d.trains?.includes(Object.values(ENTITY_DEFS).find((b) => b.line === def.line && b.tier === 0)!.kind))!.kind;
    t[3000 + def.kind] = {
      id: 3000 + def.kind, type: 'upgrade', unitLine: def.line, from: prev.kind, to: def.kind,
      name: `Upgrade to ${def.name}`,
      desc: `Every ${prev.name.toLowerCase()} becomes a ${def.name.toLowerCase()}. ${def.desc}`,
      cost: scaleBy(def.cost, 4), time: 25 + def.tier * 5, age: def.minAge ?? def.tier, at,
    };
  }
  t[MISSILE_SHIELD] = {
    id: MISSILE_SHIELD, type: 'shield', name: 'Missile Shield',
    desc: 'Enemy missiles, nuclear or not, cannot strike anywhere inside your borders (those already in the air fall harmlessly). Turns the Armageddon clock back by two launches. Needs Military 7.',
    cost: { metal: 3000, knowledge: 4000 }, time: 150, age: 7, at: EntityKind.Library,
  };
  return t;
}

export const TECHS: Record<number, TechDef> = build();

/** Research cost after Science discounts. */
export function techCost(t: TechDef, scienceLevel: number): Cost {
  return scaleBy(t.cost, Math.max(0.4, 1 - (SCIENCE_DISCOUNT_PCT * scienceLevel) / 100));
}

export const lineTechId = (line: LibraryLine, level: number) => 2000 + LIBRARY_LINES.indexOf(line) * 10 + level;
