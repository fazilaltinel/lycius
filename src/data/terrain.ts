import { ResourceBag } from './resources';

export const enum Terrain {
  DeepWater = 0,
  Shallows = 1,
  Beach = 2,
  Grass = 3,
  Steppe = 4,
  Hill = 5,
  Mountain = 6,
  /** A shallow river crossing: land units wade over, ships cannot pass. */
  Ford = 7,
}

export const SEA_LEVEL = 64;

export interface TerrainInfo {
  name: string;
  landPassable: boolean;
  navalPassable: boolean;
  buildable: boolean;
}

export const TERRAIN: Record<Terrain, TerrainInfo> = {
  [Terrain.DeepWater]: { name: 'Deep water', landPassable: false, navalPassable: true, buildable: false },
  [Terrain.Shallows]: { name: 'Shallows', landPassable: false, navalPassable: true, buildable: false },
  [Terrain.Beach]: { name: 'Beach', landPassable: true, navalPassable: false, buildable: true },
  [Terrain.Grass]: { name: 'Grassland', landPassable: true, navalPassable: false, buildable: true },
  [Terrain.Steppe]: { name: 'Steppe', landPassable: true, navalPassable: false, buildable: true },
  [Terrain.Hill]: { name: 'Hills', landPassable: true, navalPassable: false, buildable: true },
  [Terrain.Mountain]: { name: 'Mountains', landPassable: false, navalPassable: false, buildable: false },
  [Terrain.Ford]: { name: 'Ford', landPassable: true, navalPassable: false, buildable: false },
};

export const enum DepositKind {
  Ore = 1,
  Oil = 2,
  // Rare resources: income while inside your borders.
  Spices = 10,
  Silk = 11,
  Gems = 12,
  Horses = 13,
  // At sea: worked by fishing boats.
  Fish = 20,
  Whale = 21,
  /** Ancient ruins: the first unit to reach them collects a bounty. */
  Ruins = 22,
}

/** What a rare resource pays per minute while it lies inside your borders. */
export const RARE_INCOME: Partial<Record<DepositKind, Partial<ResourceBag>>> = {
  [DepositKind.Spices]: { food: 20, wealth: 12 },
  [DepositKind.Silk]: { wealth: 30 },
  [DepositKind.Gems]: { wealth: 20, metal: 12 },
  [DepositKind.Horses]: { food: 18, metal: 8 },
};

/** Map style id (see src/data/maps.ts); older saves may hold the four first layouts. */
export type MapType = string;
/** The look of the land: ground colours, tree mix, snow on the peaks. */
export type Climate = 'temperate' | 'arid' | 'forest' | 'snow' | 'steppe';
export type MapSize = 'small' | 'medium' | 'large';

export const MAP_TILES: Record<MapSize, number> = {
  small: 128,
  medium: 160,
  large: 200,
};
