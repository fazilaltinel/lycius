export const enum Terrain {
  DeepWater = 0,
  Shallows = 1,
  Beach = 2,
  Grass = 3,
  Steppe = 4,
  Hill = 5,
  Mountain = 6,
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
};

export const enum DepositKind {
  Ore = 1,
  Oil = 2,
  // Rare resources (merchants), placed from milestone 3 onward.
  Spices = 10,
  Silk = 11,
  Gems = 12,
  Horses = 13,
}

export type MapType = 'continental' | 'islands' | 'highlands' | 'coastal';
export type MapSize = 'small' | 'medium' | 'large';

export const MAP_TILES: Record<MapSize, number> = {
  small: 128,
  medium: 160,
  large: 200,
};
