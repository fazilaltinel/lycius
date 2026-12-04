import { ResourceBag, ResourceId } from './resources';

// Entity definitions. All balance numbers live here.
export const enum EntityKind {
  City = 1,
  Citizen = 2,
  Scout = 3,
  Farm = 4,
  WoodCamp = 5,
  Mine = 6,
  Barracks = 7,
  Stable = 8,
  SiegeWorks = 9,
  Spearman = 10,
  Bowman = 11,
  Rider = 12,
  Catapult = 13,
}

/** Combat classes for the counter table. */
export type ArmorClass = 'infantry' | 'ranged' | 'cavalry' | 'siege' | 'citizen' | 'building';

export interface AttackDef {
  /** Base damage per hit. */
  damage: number;
  /** Reach in tiles (melee ≈ 0.6). */
  range: number;
  /** Seconds between hits. */
  cooldown: number;
  /** Projectile flight speed in tiles/second; omitted = melee (instant). */
  projectile?: number;
  /** Projectile look on the client. */
  missile?: 'arrow' | 'stone';
}

/**
 * Counter table: damage multiplier in percent, attacker class → target class.
 * Missing entries are 100%.
 */
export const COUNTERS: Record<string, Partial<Record<ArmorClass, number>>> = {
  infantry: { cavalry: 250, siege: 150, building: 50 },
  ranged: { infantry: 150, siege: 60, building: 20 },
  cavalry: { ranged: 200, siege: 250, citizen: 150, building: 40 },
  siege: { building: 400, infantry: 40, ranged: 40, cavalry: 40, citizen: 40 },
  building: {},
};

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
  armor: ArmorClass;
  attack?: AttackDef;
  desc: string;
}

export const FARM_RANGE = 9;
export const FARMS_PER_CITY = 5;
export const FOREST_RANGE = 4;

export const ENTITY_DEFS: Record<number, EntityDef> = {
  [EntityKind.City]: {
    kind: EntityKind.City, name: 'City', building: true, footprint: 4, hp: 3000, speed: 0, sight: 12, radius: 0,
    cost: { food: 150, timber: 200, metal: 100 }, time: 60, placement: 'territory',
    trains: [EntityKind.Citizen], border: 13, armor: 'building',
    attack: { damage: 6, range: 8, cooldown: 2, projectile: 14, missile: 'arrow' },
    desc: 'Seat of your territory. Trains citizens and projects your national border.',
  },
  [EntityKind.Citizen]: {
    kind: EntityKind.Citizen, name: 'Citizen', building: false, footprint: 0, hp: 60, speed: 2.5, sight: 6, radius: 0.28,
    cost: { food: 50 }, time: 6, builder: true, armor: 'citizen',
    desc: 'Builds structures and gathers food, timber and metal.',
  },
  [EntityKind.Scout]: {
    kind: EntityKind.Scout, name: 'Scout', building: false, footprint: 0, hp: 90, speed: 4.5, sight: 11, radius: 0.38,
    cost: { food: 60 }, time: 8, armor: 'cavalry',
    desc: 'Fast rider with long sight. Reveals the map and spots rare resources.',
  },
  [EntityKind.Farm]: {
    kind: EntityKind.Farm, name: 'Farm', building: true, footprint: 3, hp: 400, speed: 0, sight: 3, radius: 0,
    cost: { timber: 50 }, time: 10, placement: 'nearCity',
    gather: { resource: 'food', rate: 36, slots: 4 }, armor: 'building',
    desc: `Endless food. Build within ${FARM_RANGE} tiles of a city, up to ${FARMS_PER_CITY} per city.`,
  },
  [EntityKind.WoodCamp]: {
    kind: EntityKind.WoodCamp, name: "Woodcutter's camp", building: true, footprint: 2, hp: 500, speed: 0, sight: 4, radius: 0,
    cost: { timber: 60 }, time: 12, placement: 'nearForest',
    gather: { resource: 'timber', rate: 30, slots: 6 }, armor: 'building',
    desc: `Endless timber. Build within ${FOREST_RANGE} tiles of a forest.`,
  },
  [EntityKind.Mine]: {
    kind: EntityKind.Mine, name: 'Mine', building: true, footprint: 2, hp: 600, speed: 0, sight: 4, radius: 0,
    cost: { timber: 80 }, time: 15, placement: 'onOre',
    gather: { resource: 'metal', rate: 26, slots: 6 }, armor: 'building',
    desc: 'Endless metal. Build on an ore deposit.',
  },
  // ---------------------------------------------------------------- military buildings
  [EntityKind.Barracks]: {
    kind: EntityKind.Barracks, name: 'Barracks', building: true, footprint: 3, hp: 1200, speed: 0, sight: 5, radius: 0,
    cost: { timber: 120 }, time: 25, placement: 'territory', armor: 'building',
    trains: [EntityKind.Spearman, EntityKind.Bowman],
    desc: 'Trains foot soldiers: spearmen and bowmen.',
  },
  [EntityKind.Stable]: {
    kind: EntityKind.Stable, name: 'Stable', building: true, footprint: 3, hp: 1200, speed: 0, sight: 5, radius: 0,
    cost: { timber: 140 }, time: 25, placement: 'territory', armor: 'building',
    trains: [EntityKind.Rider],
    desc: 'Trains cavalry.',
  },
  [EntityKind.SiegeWorks]: {
    kind: EntityKind.SiegeWorks, name: 'Siege works', building: true, footprint: 3, hp: 1000, speed: 0, sight: 5, radius: 0,
    cost: { timber: 150, metal: 50 }, time: 30, placement: 'territory', armor: 'building',
    trains: [EntityKind.Catapult],
    desc: 'Builds siege engines that tear down buildings.',
  },
  // ---------------------------------------------------------------- military units
  [EntityKind.Spearman]: {
    kind: EntityKind.Spearman, name: 'Spearman', building: false, footprint: 0, hp: 100, speed: 2.6, sight: 7, radius: 0.3,
    cost: { food: 40, metal: 20 }, time: 8, armor: 'infantry',
    attack: { damage: 10, range: 0.6, cooldown: 1.5 },
    desc: 'Heavy infantry. Strong against cavalry and siege.',
  },
  [EntityKind.Bowman]: {
    kind: EntityKind.Bowman, name: 'Bowman', building: false, footprint: 0, hp: 70, speed: 2.6, sight: 8, radius: 0.28,
    cost: { food: 25, timber: 35 }, time: 8, armor: 'ranged',
    attack: { damage: 8, range: 6, cooldown: 1.8, projectile: 12, missile: 'arrow' },
    desc: 'Ranged foot soldier. Strong against infantry, weak against cavalry.',
  },
  [EntityKind.Rider]: {
    kind: EntityKind.Rider, name: 'Rider', building: false, footprint: 0, hp: 140, speed: 4, sight: 8, radius: 0.38,
    cost: { food: 60, metal: 40 }, time: 10, armor: 'cavalry',
    attack: { damage: 11, range: 0.7, cooldown: 1.6 },
    desc: 'Fast cavalry. Runs down archers, siege and citizens; fears spearmen.',
  },
  [EntityKind.Catapult]: {
    kind: EntityKind.Catapult, name: 'Catapult', building: false, footprint: 0, hp: 120, speed: 1.6, sight: 9, radius: 0.45,
    cost: { timber: 120, metal: 60 }, time: 15, armor: 'siege',
    attack: { damage: 40, range: 8, cooldown: 4, projectile: 7, missile: 'stone' },
    desc: 'Siege engine. Wrecks buildings from range; weak against units.',
  },
};

/** Buildings a citizen can construct, in command-grid order. */
export const CITIZEN_BUILDS: EntityKind[] = [
  EntityKind.Farm, EntityKind.WoodCamp, EntityKind.Mine, EntityKind.City,
  EntityKind.Barracks, EntityKind.Stable, EntityKind.SiegeWorks,
];

/** Damage after the counter table, at least 1. */
export function counterDamage(attacker: EntityDef, target: EntityDef): number {
  const pct = COUNTERS[attacker.armor]?.[target.armor] ?? 100;
  return Math.max(1, Math.floor((attacker.attack!.damage * pct) / 100));
}

/** Gather rate caps per minute by age (raised by Commerce research in milestone 5). */
export const BASE_GATHER_CAP: Record<'food' | 'timber' | 'metal', number> = { food: 240, timber: 240, metal: 180 };

export const CITY_LIMIT_START = 2;

export function canAfford(res: ResourceBag, cost: Cost): boolean {
  for (const k in cost) if ((res as Record<string, number>)[k] < (cost as Record<string, number>)[k]) return false;
  return true;
}
