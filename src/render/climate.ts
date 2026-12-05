import { Climate, Terrain } from '../data/terrain';

/**
 * The look of each climate, as in RoN's terrain sets: ground colours, the
 * patches of lusher and drier ground over them, how forests tint the floor,
 * which trees grow, and whether the peaks are snowed over.
 */
export interface ClimateLook {
  ground: Record<Terrain, string>;
  lush: string;
  dry: string;
  forestTint: string;
  rock: string;
  /** Share of conifers among the trees (0 broadleaf only, 1 pines only). */
  pines: number;
  /** Mountains wear snow. */
  snowPeaks: boolean;
  water: string;
}

const BASE = {
  [Terrain.DeepWater]: '#3d5d74',
  [Terrain.Shallows]: '#6f8f8a',
  [Terrain.Ford]: '#8aa596',
};

export const CLIMATES: Record<Climate, ClimateLook> = {
  temperate: {
    ground: { ...BASE, [Terrain.Beach]: '#d9c89b', [Terrain.Grass]: '#78a04f', [Terrain.Steppe]: '#a9a764', [Terrain.Hill]: '#8f8a62', [Terrain.Mountain]: '#8e8b91' },
    lush: '#5f9a3e', dry: '#b3a866', forestTint: '#4f7a3a', rock: '#8b806d', pines: 0.35, snowPeaks: false, water: '#4c7fa8',
  },
  forest: {
    ground: { ...BASE, [Terrain.Beach]: '#cdbd8c', [Terrain.Grass]: '#5f9441', [Terrain.Steppe]: '#7f9a4c', [Terrain.Hill]: '#6f7f4c', [Terrain.Mountain]: '#7d7f7a' },
    lush: '#4f8a34', dry: '#8f9a55', forestTint: '#3c6a30', rock: '#77735f', pines: 0.25, snowPeaks: false, water: '#3f7590',
  },
  arid: {
    ground: { ...BASE, [Terrain.Shallows]: '#79a39a', [Terrain.Beach]: '#e6d3a3', [Terrain.Grass]: '#c8ad72', [Terrain.Steppe]: '#d6b97e', [Terrain.Hill]: '#b9946a', [Terrain.Mountain]: '#a98d72' },
    lush: '#a9a663', dry: '#ddc38b', forestTint: '#8a8f4f', rock: '#a58663', pines: 0.1, snowPeaks: false, water: '#4f8fa8',
  },
  steppe: {
    ground: { ...BASE, [Terrain.Beach]: '#d6c597', [Terrain.Grass]: '#9aa25e', [Terrain.Steppe]: '#b6ad6e', [Terrain.Hill]: '#99905f', [Terrain.Mountain]: '#8f8a86' },
    lush: '#8a9c55', dry: '#c2b479', forestTint: '#60773e', rock: '#928672', pines: 0.55, snowPeaks: false, water: '#4a7c9c',
  },
  snow: {
    ground: { ...BASE, [Terrain.Shallows]: '#7d97a0', [Terrain.Ford]: '#a2b6ba', [Terrain.Beach]: '#cfd2cc', [Terrain.Grass]: '#dfe5e6', [Terrain.Steppe]: '#c9d1cf', [Terrain.Hill]: '#b9bfbd', [Terrain.Mountain]: '#a7abb0' },
    lush: '#e9eef0', dry: '#bcc3bd', forestTint: '#8a9a8e', rock: '#8f9396', pines: 0.92, snowPeaks: true, water: '#47708a',
  },
};

export const climateLook = (c: Climate | undefined): ClimateLook => CLIMATES[c ?? 'temperate'] ?? CLIMATES.temperate;
