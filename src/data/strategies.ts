import type { UnitLine } from './entities';
import type { NationId } from './nations';

interface Strategy {
  openingSeconds: number;
  workers: number;
  preference: UnitLine;
  modern: UnitLine;
  weight: number;
}

/** Preferences use the same economy and available unit lines as a human player. */
export const STRATEGIES: Record<NationId, Strategy> = {
  tauria: { openingSeconds: 12, workers: 1, preference: 'heavy', modern: 'heavy', weight: 9 },
  ankyria: { openingSeconds: 0, workers: 1, preference: 'ranged', modern: 'armor', weight: 4 },
  kutaria: { openingSeconds: -35, workers: -1, preference: 'cavalry', modern: 'armor', weight: 13 },
  lydora: { openingSeconds: 22, workers: 3, preference: 'heavy', modern: 'ranged', weight: 4 },
  hattora: { openingSeconds: 10, workers: 0, preference: 'siege', modern: 'siege', weight: 7 },
  gordia: { openingSeconds: -10, workers: 0, preference: 'ranged', modern: 'bomber', weight: 8 },
};
