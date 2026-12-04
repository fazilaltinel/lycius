import { ResourceBag, ResourceId } from './resources';

// Entity definitions. All balance numbers live here.
export const enum EntityKind {
  City = 1,
  Citizen = 2,
  Scout = 3,
  Farm = 4,
  WoodCamp = 5,
  Mine = 6,
}

export type Cost = Partial<ResourceBag>;

export type PlacementRule =
  /** Anywhere in your own territory. */
  | 'territory'
  /** Within `farmRange` tiles of one of your cities, with a per-city limit. */
  | 'nearCity'
  /** Forest within `forestRange` tiles. */
  | 'nearForest'
  /** Footprint must cover an ore deposit that has no mine yet. */
  | 'onOre';

export interface GatherDef {
  resource: ResourceId;
  /** Per worker, per minute. */
  rate: number;
  /** Max workers. */
  slots: number;
}

export interface EntityDef {
  kind: EntityKind;
  name: string;
  building: boolean;
  /** Footprint in tiles (buildings). Odd sizes sit on a tile center, even sizes on a tile corner. */
  footprint: number;
  hp: number;
  /** Speed in tiles per second (units). */
  speed: number;
  /** Line of sight in tiles. */
  sight: number;
  /** Collision radius in tiles (units). */
  radius: number;
  cost: Cost;
  /** Seconds to build (buildings, one builder) or train (units). */
  time: number;
  placement?: PlacementRule;
  gather?: GatherDef;
  /** Units this building can train. */
  trains?: EntityKind[];
  /** National border radius in tiles. */
  border?: number;
  /** Citizens can construct buildings. */
  builder?: boolean;
  desc: string;
}

export const FARM_RANGE = 9;
export const FARMS_PER_CITY = 5;
export const FOREST_RANGE = 4;

export const ENTITY_DEFS: Record<number, EntityDef> = {
  [EntityKind.City]: {
    kind: EntityKind.City, name: 'City', building: true, footprint: 4, hp: 3000, speed: 0, sight: 12, radius: 0,
    cost: { food: 150, timber: 200, metal: 100 }, time: 60, placement: 'territory',
    trains: [EntityKind.Citizen], border: 13,
    desc: 'Seat of your territory. Trains citizens and projects your national border.',
  },
  [EntityKind.Citizen]: {
    kind: EntityKind.Citizen, name: 'Citizen', building: false, footprint: 0, hp: 60, speed: 2.5, sight: 6, radius: 0.28,
    cost: { food: 50 }, time: 6, builder: true,
    desc: 'Builds structures and gathers food, timber and metal.',
  },
  [EntityKind.Scout]: {
    kind: EntityKind.Scout, name: 'Scout', building: false, footprint: 0, hp: 90, speed: 4.5, sight: 11, radius: 0.38,
    cost: { food: 60 }, time: 8,
    desc: 'Fast rider with long sight. Reveals the map and spots rare resources.',
  },
  [EntityKind.Farm]: {
    kind: EntityKind.Farm, name: 'Farm', building: true, footprint: 3, hp: 400, speed: 0, sight: 3, radius: 0,
    cost: { timber: 50 }, time: 10, placement: 'nearCity',
    gather: { resource: 'food', rate: 36, slots: 4 },
    desc: `Endless food. Build within ${FARM_RANGE} tiles of a city, up to ${FARMS_PER_CITY} per city.`,
  },
  [EntityKind.WoodCamp]: {
    kind: EntityKind.WoodCamp, name: "Woodcutter's camp", building: true, footprint: 2, hp: 500, speed: 0, sight: 4, radius: 0,
    cost: { timber: 60 }, time: 12, placement: 'nearForest',
    gather: { resource: 'timber', rate: 30, slots: 6 },
    desc: `Endless timber. Build within ${FOREST_RANGE} tiles of a forest.`,
  },
  [EntityKind.Mine]: {
    kind: EntityKind.Mine, name: 'Mine', building: true, footprint: 2, hp: 600, speed: 0, sight: 4, radius: 0,
    cost: { timber: 80 }, time: 15, placement: 'onOre',
    gather: { resource: 'metal', rate: 26, slots: 6 },
    desc: 'Endless metal. Build on an ore deposit.',
  },
};

/** Buildings a citizen can construct, in command-grid order. */
export const CITIZEN_BUILDS: EntityKind[] = [EntityKind.Farm, EntityKind.WoodCamp, EntityKind.Mine, EntityKind.City];

/** Gather rate caps per minute by age (raised by Commerce research in milestone 5). */
export const BASE_GATHER_CAP: Record<'food' | 'timber' | 'metal', number> = { food: 240, timber: 240, metal: 180 };

export const CITY_LIMIT_START = 2;

export function canAfford(res: ResourceBag, cost: Cost): boolean {
  for (const k in cost) if ((res as Record<string, number>)[k] < (cost as Record<string, number>)[k]) return false;
  return true;
}
