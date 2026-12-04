import { EntityKind, UnitLine } from './entities';

/**
 * Lasting modifiers for a player, from their nation and the wonders they own.
 * Percentages are of the base value (100 = no change).
 */
export interface Mods {
  capPct: number;
  researchPct: number;
  trainPct: number;
  popBonus: number;
  cityBonus: number;
  borderBonus: number;
  cityCostPct: number;
  /** Unit cost by line ('naval' also covers transports and docks). */
  lineCostPct: Partial<Record<UnitLine, number>>;
  lineSpeedPct: Partial<Record<UnitLine, number>>;
  attritionTakenPct: number;
  attritionDealtBonus: number;
  revealMap: boolean;
}

export const baseMods = (): Mods => ({
  capPct: 100, researchPct: 100, trainPct: 100, popBonus: 0, cityBonus: 0, borderBonus: 0, cityCostPct: 100,
  lineCostPct: {}, lineSpeedPct: {}, attritionTakenPct: 100, attritionDealtBonus: 0, revealMap: false,
});

/** Nation bonuses (also shown in the lobby). */
export const NATION_BONUS: Record<string, { text: string; apply: (m: Mods) => void }> = {
  aurelia: { text: 'Gather caps +20%.', apply: (m) => { m.capPct += 20; } },
  ironmark: { text: 'Units train 6% faster; heavy infantry 15% cheaper.', apply: (m) => { m.trainPct -= 6; m.lineCostPct.heavy = 85; } },
  solmir: { text: '+1 city limit, +2 border radius, cities a third cheaper.', apply: (m) => { m.cityBonus += 1; m.borderBonus += 2; m.cityCostPct = 67; } },
  elyria: { text: 'Research 20% cheaper.', apply: (m) => { m.researchPct -= 20; } },
  thessara: { text: 'Ships, transports and docks 25% cheaper; gather caps +10%.', apply: (m) => { m.lineCostPct.naval = 75; m.capPct += 10; } },
  varka: { text: 'Cavalry 20% and armor 15% faster; your units take half attrition.', apply: (m) => { m.lineSpeedPct.cavalry = 120; m.lineSpeedPct.armor = 115; m.attritionTakenPct = 50; } },
};

export const WONDER_BONUS: Partial<Record<EntityKind, (m: Mods) => void>> = {
  [EntityKind.Pyramids]: (m) => { m.popBonus += 40; },
  [EntityKind.Colossus]: (m) => { m.capPct += 20; },
  [EntityKind.GreatLibrary]: (m) => { m.researchPct -= 25; },
  [EntityKind.GreatWall]: (m) => { m.attritionDealtBonus += 3; },
  [EntityKind.ForbiddenCity]: (m) => { m.cityBonus += 2; },
  [EntityKind.RoyalPalace]: (m) => { m.trainPct -= 25; },
  [EntityKind.LibertyStatue]: (m) => { m.popBonus += 60; },
  [EntityKind.SpaceProgram]: (m) => { m.revealMap = true; },
};

export function computeMods(nation: string, wonders: EntityKind[], difficulty?: string): Mods {
  const m = baseMods();
  NATION_BONUS[nation]?.apply(m);
  // Computer difficulty: a gather handicap or bonus on top of smarter play (tough also sees the whole map).
  if (difficulty === 'easy') m.capPct -= 25;
  if (difficulty === 'hard') m.capPct += 12;
  if (difficulty === 'tough') { m.capPct += 25; m.trainPct -= 10; }
  for (const w of wonders) WONDER_BONUS[w]?.(m);
  m.trainPct = Math.max(40, m.trainPct);
  m.researchPct = Math.max(40, m.researchPct);
  return m;
}
