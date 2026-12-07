import { EntityKind, UnitLine } from './entities';
import { NationId, nationId } from './nations';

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
  /** Extra attrition dealt in your land, percent. */
  attritionDealtPct: number;
  revealMap: boolean;
}

export const baseMods = (): Mods => ({
  capPct: 100, researchPct: 100, trainPct: 100, popBonus: 0, cityBonus: 0, borderBonus: 0, cityCostPct: 100,
  lineCostPct: {}, lineSpeedPct: {}, attritionTakenPct: 100, attritionDealtPct: 0, revealMap: false,
});

/** Nation bonuses (also shown in the lobby), one per national strength. */
export const NATION_BONUS: Record<NationId, { text: string; apply: (m: Mods) => void }> = {
  // Defense: heavy infantry and a hostile homeland.
  tauria: {
    text: 'Heavy infantry 15% cheaper; enemies take 50% more attrition in your land; +1 border radius.',
    apply: (m) => { m.lineCostPct.heavy = 85; m.attritionDealtPct += 50; m.borderBonus += 1; },
  },
  // Versatility: logistics and expansion.
  ankyria: {
    text: '+1 city limit, cities a quarter cheaper; units train 5% faster and take a quarter less attrition.',
    apply: (m) => { m.cityBonus += 1; m.cityCostPct = 75; m.trainPct -= 5; m.attritionTakenPct = 75; },
  },
  // Cavalry: speed on horse and later on tracks.
  kutaria: {
    text: 'Cavalry 20% and armor 15% faster; cavalry 10% cheaper; your units take half attrition.',
    apply: (m) => { m.lineSpeedPct.cavalry = 120; m.lineSpeedPct.armor = 115; m.lineCostPct.cavalry = 90; m.attritionTakenPct = 50; },
  },
  // Economy: higher gather caps.
  lydora: { text: 'Gather caps +20%.', apply: (m) => { m.capPct += 20; } },
  // Siege: cheaper engines and a faster war machine.
  hattora: {
    text: 'Siege and artillery 20% cheaper; armor 10% cheaper; units train 6% faster.',
    apply: (m) => { m.lineCostPct.siege = 80; m.lineCostPct.armor = 90; m.trainPct -= 6; },
  },
  // Technology: cheaper research and archers.
  gordia: {
    text: 'Research 20% cheaper; ranged units 10% cheaper.',
    apply: (m) => { m.researchPct -= 20; m.lineCostPct.ranged = 90; },
  },
};

export const WONDER_BONUS: Partial<Record<EntityKind, (m: Mods) => void>> = {
  [EntityKind.Pyramids]: (m) => { m.popBonus += 40; },
  [EntityKind.Colossus]: (m) => { m.capPct += 20; },
  [EntityKind.GreatLibrary]: (m) => { m.researchPct -= 25; },
  [EntityKind.GreatWall]: (m) => { m.attritionDealtPct += 50; },
  [EntityKind.ForbiddenCity]: (m) => { m.cityBonus += 2; },
  [EntityKind.RoyalPalace]: (m) => { m.trainPct -= 25; },
  [EntityKind.LibertyStatue]: (m) => { m.popBonus += 60; },
  [EntityKind.SpaceProgram]: (m) => { m.revealMap = true; },
};

export function computeMods(nation: string, wonders: EntityKind[], difficulty?: string): Mods {
  const m = baseMods();
  NATION_BONUS[nationId(nation)]?.apply(m);
  // Computer difficulty: a gather handicap or bonus on top of smarter play (tough also sees the whole map).
  if (difficulty === 'easy') m.capPct -= 25;
  if (difficulty === 'hard') m.capPct += 12;
  if (difficulty === 'tough') { m.capPct += 25; m.trainPct -= 10; }
  for (const w of wonders) WONDER_BONUS[w]?.(m);
  m.trainPct = Math.max(40, m.trainPct);
  m.researchPct = Math.max(40, m.researchPct);
  return m;
}
