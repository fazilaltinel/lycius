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
  Library = 14,
  Market = 15,
  // Upgrade tiers (Classical → Gunpowder)
  Hoplite = 20,
  Pikeman = 21,
  Halberdier = 22,
  CompositeBowman = 23,
  Crossbowman = 24,
  Musketeer = 25,
  Horseman = 26,
  Knight = 27,
  Cuirassier = 28,
  Trebuchet = 29,
  Bombard = 30,
  // Enlightenment → Information
  Fusilier = 31,
  Rifleman = 32,
  Infantry = 33,
  AssaultInfantry = 34,
  Grenadier = 35,
  MachineGunner = 36,
  AntiTank = 37,
  MissileTeam = 38,
  Dragoon = 39,
  Cannon = 40,
  FieldGun = 41,
  Howitzer = 42,
  RocketArtillery = 43,
  ArmoredCar = 44,
  Tank = 45,
  BattleTank = 46,
  Factory = 47,
  OilWell = 48,
  // Navy
  Dock = 49,
  Transport = 50,
  Galley = 51,
  WarGalley = 52,
  Galleon = 53,
  Frigate = 54,
  Ironclad = 55,
  Destroyer = 56,
  Cruiser = 57,
  // Air
  Airbase = 58,
  Biplane = 59,
  Fighter = 60,
  JetFighter = 61,
  Bomber = 62,
  HeavyBomber = 63,
  StealthBomber = 64,
  Gunship = 65,
  AttackHelicopter = 66,
  AAGun = 67,
  MobileSAM = 68,
  // Wonders
  Pyramids = 69,
  Colossus = 70,
  GreatLibrary = 71,
  GreatWall = 72,
  ForbiddenCity = 73,
  RoyalPalace = 74,
  LibertyStatue = 75,
  SpaceProgram = 76,
  // Nuclear
  MissileSilo = 77,
  Nuke = 78,
  // Sea economy
  FishingBoat = 79,
  OilPlatform = 80,
  // Conventional missile (rocket, then cruise missile)
  Rocket = 81,
  // Fixed air defence (upgrades with the age, as RoN's lookout line does)
  AirDefenseGun = 82,
  RadarAirDefense = 83,
  SamSite = 84,
  SupplyWagon = 85,
}

/** Unit upgrade lines. Each line's units replace each other as you research upgrades. */
export type UnitLine = 'heavy' | 'ranged' | 'cavalry' | 'siege' | 'armor' | 'naval' | 'fighter' | 'bomber' | 'heli' | 'antiair';

/** Combat classes for the counter table. */
export type ArmorClass = 'infantry' | 'ranged' | 'cavalry' | 'siege' | 'armor' | 'naval' | 'air' | 'citizen' | 'building';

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
  missile?: 'arrow' | 'stone' | 'shot' | 'shell';
}

/**
 * Counter table: damage multiplier in percent, attacker class → target class.
 * Missing entries are 100%.
 */
export const COUNTERS: Record<string, Partial<Record<ArmorClass, number>>> = {
  infantry: { cavalry: 250, siege: 150, building: 50, armor: 30, naval: 40 },
  ranged: { infantry: 150, siege: 60, building: 20, armor: 25, naval: 50 },
  cavalry: { ranged: 200, siege: 250, citizen: 150, building: 40, armor: 20, naval: 30 },
  siege: { building: 400, infantry: 40, ranged: 40, cavalry: 40, citizen: 40, armor: 60, naval: 150 },
  armor: { infantry: 150, ranged: 150, cavalry: 150, citizen: 150, siege: 150, building: 80, naval: 60 },
  air: {},
  naval: { building: 150, citizen: 120, siege: 120, infantry: 80, ranged: 80, cavalry: 80, armor: 60 },
  building: { armor: 30, naval: 60 },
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
  | 'onOre'
  /** Footprint must cover an oil deposit. */
  | 'onOil'
  /** Land at the shore: water must touch the footprint. */
  | 'coast'
  /** Open water over an offshore oil field, within reach of one of your docks. */
  | 'onSeaOil';

export interface GatherDef {
  resource: ResourceId;
  /** Per worker, per minute. */
  rate: number;
  /** Max workers. */
  slots: number;
  /** Runs itself at full crew (oil platforms): no citizens needed. */
  auto?: boolean;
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
  /** Earliest age (0 = Ancient) to build or train this. */
  minAge?: number;
  /** Builds itself once placed (oil platforms, out at sea where citizens cannot go). */
  selfBuild?: boolean;
  /** Upgrade line and tier (0 = base unit). */
  line?: UnitLine;
  /**
   * Last age this line is fielded in. In the next age every unit of the line is
   * refitted into `successor`'s current tier, and its buildings train that instead
   * (as cavalry becomes armor in the Industrial age).
   */
  lastAge?: number;
  successor?: UnitLine;
  tier?: number;
  /** Look variant for the renderer (higher tiers add armor, longer weapons…). */
  look?: number;
  /** Per-unit damage multipliers (percent) that override the counter table. */
  bonus?: Partial<Record<ArmorClass, number>>;
  /** Moves on water. */
  naval?: boolean;
  /** Land units it can carry (transports). */
  capacity?: number;
  /** Flies (ignores terrain). Planes need fuel; helicopters hover. */
  air?: boolean;
  heli?: boolean;
  /** Seconds of flight before returning to an airbase (planes). */
  fuel?: number;
  /** Can shoot at aircraft. */
  antiAir?: boolean;
  /** Shoots only at aircraft (air defence buildings). */
  airOnly?: boolean;
  /** Wonder: one of a kind per game, worth score and a lasting bonus. */
  wonder?: boolean;
  desc: string;
}

export const FARM_RANGE = 9;
/** Fishing: income per boat working a spot, per minute. */
export const FISH_FOOD = 30;
export const WHALE_FOOD = 22;
export const WHALE_METAL = 16;
/** Oil platforms must be within this many tiles of one of your docks. */
export const PLATFORM_RANGE = 24;
export const FARMS_PER_CITY = 5;
export const FOREST_RANGE = 4;

/** Tiles around a supply wagon in which its owner's units take no attrition. */
export const SUPPLY_RANGE = 8;

export const ENTITY_DEFS: Record<number, EntityDef> = {
  [EntityKind.City]: {
    kind: EntityKind.City, name: 'City', building: true, footprint: 4, hp: 3000, speed: 0, sight: 12, radius: 0,
    cost: { food: 150, timber: 200, metal: 100 }, time: 60, placement: 'territory',
    trains: [EntityKind.Citizen], border: 13, armor: 'building',
    attack: { damage: 6, range: 8, cooldown: 2, projectile: 14, missile: 'arrow' },
    desc: 'Seat of your territory. Trains citizens and projects your national border. Found it on your own land or on unclaimed land beyond your borders, even on another island.',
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
    desc: 'Trains cavalry. From the Industrial age the horses give way to armored cars and tanks.',
  },
  [EntityKind.SiegeWorks]: {
    kind: EntityKind.SiegeWorks, name: 'Siege works', building: true, footprint: 3, hp: 1000, speed: 0, sight: 5, radius: 0,
    cost: { timber: 150, metal: 50 }, time: 30, placement: 'territory', armor: 'building', minAge: 1,
    trains: [EntityKind.Catapult, EntityKind.SupplyWagon],
    desc: 'Builds siege engines that tear down buildings, and supply wagons.',
  },
  // ---------------------------------------------------------------- support
  [EntityKind.SupplyWagon]: {
    kind: EntityKind.SupplyWagon, name: 'Supply wagon', building: false, footprint: 0, hp: 200, speed: 2.6, sight: 7, radius: 0.42,
    cost: { food: 60, timber: 60 }, time: 15, armor: 'siege', minAge: 1,
    desc: `Your units within ${SUPPLY_RANGE} tiles take no attrition in enemy land. A supply truck from the Industrial Age.`,
  },
  // ---------------------------------------------------------------- military units
  [EntityKind.Spearman]: {
    kind: EntityKind.Spearman, line: 'heavy', tier: 0, name: 'Spearman', building: false, footprint: 0, hp: 100, speed: 2.6, sight: 7, radius: 0.3,
    cost: { food: 40, metal: 20 }, time: 8, armor: 'infantry',
    attack: { damage: 10, range: 0.6, cooldown: 1.5 },
    desc: 'Heavy infantry. Strong against cavalry and siege.',
  },
  [EntityKind.Bowman]: {
    kind: EntityKind.Bowman, line: 'ranged', tier: 0, name: 'Bowman', building: false, footprint: 0, hp: 70, speed: 2.6, sight: 8, radius: 0.28,
    cost: { food: 25, timber: 35 }, time: 8, armor: 'ranged',
    attack: { damage: 8, range: 6, cooldown: 1.8, projectile: 12, missile: 'arrow' },
    desc: 'Ranged foot soldier. Strong against infantry, weak against cavalry.',
  },
  [EntityKind.Rider]: {
    kind: EntityKind.Rider, line: 'cavalry', tier: 0, lastAge: 4, successor: 'armor', name: 'Rider', building: false, footprint: 0, hp: 140, speed: 4, sight: 8, radius: 0.38,
    cost: { food: 60, metal: 40 }, time: 10, armor: 'cavalry',
    attack: { damage: 11, range: 0.7, cooldown: 1.6 },
    desc: 'Fast cavalry. Runs down archers, siege and citizens; fears spearmen.',
  },
  [EntityKind.Catapult]: {
    kind: EntityKind.Catapult, line: 'siege', tier: 0, minAge: 1, name: 'Catapult', building: false, footprint: 0, hp: 120, speed: 1.6, sight: 9, radius: 0.45,
    cost: { timber: 120, metal: 60 }, time: 15, armor: 'siege',
    attack: { damage: 40, range: 8, cooldown: 4, projectile: 7, missile: 'stone' },
    desc: 'Siege engine. Wrecks buildings from range; weak against units.',
  },
  // ---------------------------------------------------------------- knowledge and wealth
  [EntityKind.Library]: {
    kind: EntityKind.Library, name: 'Library', building: true, footprint: 3, hp: 900, speed: 0, sight: 5, radius: 0,
    cost: { timber: 150 }, time: 25, placement: 'territory', armor: 'building',
    gather: { resource: 'knowledge', rate: 24, slots: 5 },
    desc: 'Research the four lines and advance through the ages. Scholars working here produce knowledge.',
  },
  [EntityKind.Market]: {
    kind: EntityKind.Market, name: 'Market', building: true, footprint: 3, hp: 900, speed: 0, sight: 5, radius: 0,
    cost: { timber: 150 }, time: 25, placement: 'territory', armor: 'building',
    gather: { resource: 'wealth', rate: 24, slots: 5 },
    desc: 'Traders working here produce wealth.',
  },
  // ---------------------------------------------------------------- industry
  [EntityKind.OilWell]: {
    kind: EntityKind.OilWell, name: 'Oil well', building: true, footprint: 2, hp: 700, speed: 0, sight: 4, radius: 0,
    cost: { timber: 150, metal: 100 }, time: 20, placement: 'onOil', armor: 'building', minAge: 5,
    gather: { resource: 'oil', rate: 30, slots: 4 },
    desc: 'Pumps oil from a deposit. Oil fuels armor and modern artillery.',
  },
  [EntityKind.Factory]: {
    kind: EntityKind.Factory, name: 'Factory', building: true, footprint: 3, hp: 1600, speed: 0, sight: 5, radius: 0,
    cost: { timber: 300, metal: 250 }, time: 35, placement: 'territory', armor: 'building', minAge: 5,
    trains: [EntityKind.ArmoredCar, EntityKind.AAGun],
    desc: 'Builds armored vehicles.',
  },
  [EntityKind.ArmoredCar]: {
    kind: EntityKind.ArmoredCar, line: 'armor', tier: 0, name: 'Armored car', building: false, footprint: 0, hp: 420, speed: 4.4, sight: 9, radius: 0.5,
    cost: { metal: 120, oil: 60 }, time: 14, armor: 'armor', minAge: 5,
    attack: { damage: 20, range: 5, cooldown: 1.2, projectile: 30, missile: 'shot' },
    desc: 'Fast wheeled armor. Shreds infantry; fears anti-tank teams.',
  },
  // ---------------------------------------------------------------- navy
  [EntityKind.Dock]: {
    kind: EntityKind.Dock, name: 'Dock', building: true, footprint: 3, hp: 1100, speed: 0, sight: 7, radius: 0,
    cost: { timber: 150 }, time: 25, placement: 'coast', armor: 'building',
    trains: [EntityKind.FishingBoat, EntityKind.Transport, EntityKind.Galley],
    desc: 'Builds ships and fishing boats; from the Industrial age it also raises oil platforms offshore. Place it on the shore.',
  },
  [EntityKind.FishingBoat]: {
    kind: EntityKind.FishingBoat, name: 'Fishing boat', building: false, footprint: 0, hp: 120, speed: 3.6, sight: 7, radius: 0.5,
    cost: { timber: 60 }, time: 10, armor: 'naval', naval: true,
    desc: `Works fish (+${FISH_FOOD} food/min) and whales (+${WHALE_FOOD} food, +${WHALE_METAL} metal/min). Finds the nearest free school by itself; one boat per spot.`,
  },
  [EntityKind.OilPlatform]: {
    kind: EntityKind.OilPlatform, name: 'Oil platform', building: true, footprint: 2, hp: 900, speed: 0, sight: 5, radius: 0,
    cost: { timber: 150, metal: 150 }, time: 30, placement: 'onSeaOil', armor: 'building', minAge: 5, selfBuild: true,
    gather: { resource: 'oil', rate: 30, slots: 3, auto: true },
    desc: `Pumps an offshore oil field (+90 oil/min) with no crew. Raise it from a dock, within ${PLATFORM_RANGE} tiles; it builds itself.`,
  },
  [EntityKind.Transport]: {
    kind: EntityKind.Transport, name: 'Transport', building: false, footprint: 0, hp: 320, speed: 4.2, sight: 8, radius: 0.7,
    cost: { timber: 100 }, time: 12, armor: 'naval', naval: true, capacity: 10,
    desc: 'Carries up to 10 land units across water. Right-click it with units to board; right-click a shore to land them.',
  },
  [EntityKind.Galley]: {
    kind: EntityKind.Galley, line: 'naval', tier: 0, name: 'Galley', building: false, footprint: 0, hp: 300, speed: 3.6, sight: 9, radius: 0.7,
    cost: { timber: 120, metal: 40 }, time: 15, armor: 'naval', naval: true, minAge: 1,
    attack: { damage: 14, range: 6, cooldown: 2, projectile: 12, missile: 'arrow' },
    desc: 'Oared warship. Rules the water and bombards the shore.',
  },
  // ---------------------------------------------------------------- air
  [EntityKind.Airbase]: {
    kind: EntityKind.Airbase, name: 'Airbase', building: true, footprint: 3, hp: 2000, speed: 0, sight: 8, radius: 0,
    cost: { timber: 300, metal: 250, oil: 100 }, time: 40, placement: 'territory', armor: 'building', minAge: 5,
    trains: [EntityKind.Biplane, EntityKind.Bomber, EntityKind.Gunship],
    desc: 'Builds and refuels aircraft. Planes return here when their fuel runs low.',
  },
  [EntityKind.Biplane]: {
    kind: EntityKind.Biplane, line: 'fighter', tier: 0, name: 'Biplane', building: false, footprint: 0, hp: 220, speed: 8.5, sight: 10, radius: 0.4,
    cost: { metal: 120, oil: 60 }, time: 14, armor: 'air', minAge: 5, air: true, fuel: 40, antiAir: true,
    attack: { damage: 18, range: 3, cooldown: 1, projectile: 40, missile: 'shot' },
    bonus: { air: 250, infantry: 50, ranged: 50, cavalry: 50, citizen: 60, siege: 50, armor: 25, naval: 40, building: 25 },
    desc: 'Fighter. Hunts aircraft; weak against the ground. Needs fuel.',
  },
  [EntityKind.Bomber]: {
    kind: EntityKind.Bomber, line: 'bomber', tier: 0, name: 'Bomber', building: false, footprint: 0, hp: 420, speed: 6.5, sight: 9, radius: 0.5,
    cost: { metal: 170, oil: 100 }, time: 18, armor: 'air', minAge: 5, air: true, fuel: 50,
    attack: { damage: 120, range: 2, cooldown: 5, projectile: 10, missile: 'shell' },
    bonus: { building: 250, naval: 150, armor: 70, siege: 120 },
    desc: 'Drops bombs on buildings, ships and armor. Cannot fight aircraft. Needs fuel.',
  },
  [EntityKind.Gunship]: {
    kind: EntityKind.Gunship, line: 'heli', tier: 0, name: 'Gunship', building: false, footprint: 0, hp: 380, speed: 6, sight: 9, radius: 0.5,
    cost: { metal: 160, oil: 90 }, time: 16, armor: 'air', minAge: 6, air: true, heli: true,
    attack: { damage: 26, range: 5, cooldown: 1.4, projectile: 30, missile: 'shot' },
    bonus: { armor: 250, infantry: 120, building: 60 },
    desc: 'Helicopter. Hovers without fuel and kills armor; any ranged unit can shoot it down.',
  },
  [EntityKind.AAGun]: {
    kind: EntityKind.AAGun, line: 'antiair', tier: 0, name: 'Anti-air gun', building: false, footprint: 0, hp: 300, speed: 2.6, sight: 10, radius: 0.45,
    cost: { metal: 120, oil: 40 }, time: 12, armor: 'siege', minAge: 5, antiAir: true,
    attack: { damage: 32, range: 9, cooldown: 1.2, projectile: 35, missile: 'shot' },
    bonus: { air: 300, infantry: 30, ranged: 30, cavalry: 30, armor: 20, siege: 30, citizen: 30, building: 10, naval: 20 },
    desc: 'Flak gun. Shreds aircraft; nearly useless against the ground.',
  },
  // ---------------------------------------------------------------- nuclear
  [EntityKind.MissileSilo]: {
    kind: EntityKind.MissileSilo, name: 'Missile silo', building: true, footprint: 3, hp: 2500, speed: 0, sight: 6, radius: 0,
    cost: { timber: 200, metal: 250, oil: 200 }, time: 40, placement: 'territory', armor: 'building', minAge: 6,
    trains: [EntityKind.Rocket, EntityKind.Nuke],
    desc: 'Builds, stores and launches missiles: rockets against single targets, nuclear missiles that flatten a whole area.',
  },
  // ---------------------------------------------------------------- air defence
  [EntityKind.AirDefenseGun]: {
    kind: EntityKind.AirDefenseGun, name: 'Air defense gun', building: true, footprint: 2, hp: 700, speed: 0, sight: 9, radius: 0,
    cost: { timber: 120, metal: 120 }, time: 13, placement: 'territory', armor: 'building', minAge: 5, lastAge: 5,
    antiAir: true, airOnly: true, attack: { damage: 34, range: 8, cooldown: 1, projectile: 35, missile: 'shot' }, bonus: { air: 300 },
    desc: 'Fixed flak emplacement. Shoots only at aircraft. Becomes a radar air defense in the Modern age.',
  },
  [EntityKind.RadarAirDefense]: {
    kind: EntityKind.RadarAirDefense, name: 'Radar air defense', building: true, footprint: 2, hp: 800, speed: 0, sight: 11, radius: 0,
    cost: { timber: 120, metal: 120 }, time: 20, placement: 'territory', armor: 'building', minAge: 6, lastAge: 6,
    antiAir: true, airOnly: true, attack: { damage: 40, range: 10, cooldown: 1, projectile: 40, missile: 'shot' }, bonus: { air: 300 },
    desc: 'Radar-laid guns that reach further and hit harder. Shoots only at aircraft. Becomes a SAM installation in the Information age.',
  },
  [EntityKind.SamSite]: {
    kind: EntityKind.SamSite, name: 'SAM installation', building: true, footprint: 2, hp: 900, speed: 0, sight: 12, radius: 0,
    cost: { timber: 120, metal: 120 }, time: 27, placement: 'territory', armor: 'building', minAge: 7,
    antiAir: true, airOnly: true, attack: { damage: 48, range: 12, cooldown: 1, projectile: 45, missile: 'shell' }, bonus: { air: 300 },
    desc: 'Salvos of radar-guided missiles: the strongest fixed air defence. Shoots only at aircraft.',
  },
  [EntityKind.Rocket]: {
    kind: EntityKind.Rocket, name: 'Rocket', building: false, footprint: 0, hp: 1, speed: 0, sight: 0, radius: 0,
    cost: { knowledge: 100, oil: 100 }, time: 11, armor: 'siege', minAge: 6,
    desc: 'Stored in the silo until launched. Hits one spot hard within range of the silo: good against wonders, cities and defences.',
  },
  [EntityKind.Nuke]: {
    kind: EntityKind.Nuke, name: 'Nuclear missile', building: false, footprint: 0, hp: 1, speed: 0, sight: 0, radius: 0,
    cost: { knowledge: 500, oil: 600 }, time: 40, armor: 'siege', minAge: 6,
    desc: 'Stored in the silo until launched. Reaches anywhere on the map and destroys everything in a wide blast.',
  },
  ...wonders(),
};
Object.assign(ENTITY_DEFS, upgradeTiers(ENTITY_DEFS));

/** Eight wonders across the ages. Effects live in src/data/bonuses.ts. */
function wonders(): Record<number, EntityDef> {
  const w = (kind: EntityKind, name: string, age: number, cost: Cost, time: number, desc: string): [number, EntityDef] => [kind, {
    kind, name, building: true, footprint: 4, hp: 4000 + age * 500, speed: 0, sight: 8, radius: 0,
    cost, time, placement: 'territory', armor: 'building', minAge: age, wonder: true, desc,
  }];
  return Object.fromEntries([
    w(EntityKind.Pyramids, 'Pyramids', 0, { food: 600, timber: 400, metal: 300, wealth: 200 }, 90, '+40 population cap.'),
    w(EntityKind.Colossus, 'Colossus', 1, { timber: 600, metal: 500, wealth: 300 }, 100, 'All gather caps +20%.'),
    w(EntityKind.GreatLibrary, 'Great Library', 1, { timber: 700, wealth: 400, knowledge: 400 }, 100, 'Research 25% cheaper.'),
    w(EntityKind.GreatWall, 'Great Wall', 2, { timber: 800, metal: 700 }, 110, 'Enemies in your land suffer 50% more attrition.'),
    w(EntityKind.ForbiddenCity, 'Forbidden City', 3, { food: 900, timber: 900, wealth: 600 }, 120, '+2 city limit.'),
    w(EntityKind.RoyalPalace, 'Royal Palace', 4, { timber: 1000, metal: 800, wealth: 800 }, 130, 'Units train 25% faster.'),
    w(EntityKind.LibertyStatue, 'Liberty Statue', 5, { metal: 1200, wealth: 1000, oil: 400 }, 140, '+60 population cap.'),
    w(EntityKind.SpaceProgram, 'Space Program', 7, { metal: 2000, wealth: 1500, oil: 1500, knowledge: 1500 }, 160, 'Satellites reveal the entire map.'),
  ]);
}

/** The air defence building of an age (none before the Industrial age). */
export function airDefenseFor(age: number): EntityKind | null {
  return age >= 7 ? EntityKind.SamSite : age >= 6 ? EntityKind.RadarAirDefense : age >= 5 ? EntityKind.AirDefenseGun : null;
}
export const AIR_DEFENSES = [EntityKind.AirDefenseGun, EntityKind.RadarAirDefense, EntityKind.SamSite];

export const WONDERS: EntityKind[] = [
  EntityKind.Pyramids, EntityKind.Colossus, EntityKind.GreatLibrary, EntityKind.GreatWall,
  EntityKind.ForbiddenCity, EntityKind.RoyalPalace, EntityKind.LibertyStatue, EntityKind.SpaceProgram,
];

/**
 * Upgrade tiers, built from each line's base unit: +22% HP and damage per tier,
 * slightly higher cost. Ages: tier n needs age n (Classical = 1).
 */
type TierSpec = [EntityKind, EntityKind, string, string, Partial<EntityDef>?];

function upgradeTiers(BASE_UNITS: Record<number, EntityDef>): Record<number, EntityDef> {
  const gun = (damage: number, range: number, cooldown: number, missile: AttackDef['missile'] = 'shot', projectile = 30): AttackDef =>
    ({ damage, range, cooldown, missile, projectile });
  const tiers: TierSpec[] = [
    // Heavy infantry: spears into line infantry
    [EntityKind.Spearman, EntityKind.Hoplite, 'Hoplite', 'Disciplined spear infantry in close order.'],
    [EntityKind.Spearman, EntityKind.Pikeman, 'Pikeman', 'Long pikes that stop any cavalry charge.'],
    [EntityKind.Spearman, EntityKind.Halberdier, 'Halberdier', 'Pole-arm infantry of the gunpowder era.'],
    [EntityKind.Spearman, EntityKind.Fusilier, 'Fusilier', 'Line infantry with flintlocks and bayonets.',
      { hp: 160, attack: gun(14, 4.5, 1.8), cost: { food: 60, metal: 40 } }],
    [EntityKind.Spearman, EntityKind.Rifleman, 'Rifleman', 'Breech-loading rifles with long reach.',
      { hp: 190, attack: gun(18, 6, 1.5), cost: { food: 70, metal: 50 } }],
    [EntityKind.Spearman, EntityKind.Infantry, 'Infantry', 'Modern riflemen in steel helmets.',
      { hp: 230, attack: gun(22, 6.5, 1.2), cost: { food: 80, metal: 60 } }],
    [EntityKind.Spearman, EntityKind.AssaultInfantry, 'Assault infantry', 'Body armor and assault rifles.',
      { hp: 270, attack: gun(26, 7, 1.0), cost: { food: 90, metal: 70 } }],
    // Ranged: bows into specialist support
    [EntityKind.Bowman, EntityKind.CompositeBowman, 'Composite bowman', 'Recurved bows with longer reach.'],
    [EntityKind.Bowman, EntityKind.Crossbowman, 'Crossbowman', 'Heavy bolts that punch through armor.'],
    [EntityKind.Bowman, EntityKind.Musketeer, 'Musketeer', 'Massed musket fire.'],
    [EntityKind.Bowman, EntityKind.Grenadier, 'Grenadier', 'Hand grenades that also crack buildings.',
      { hp: 130, attack: gun(22, 4, 2.2, 'stone', 10), bonus: { building: 120, infantry: 150 }, cost: { food: 50, timber: 30, metal: 40 } }],
    [EntityKind.Bowman, EntityKind.MachineGunner, 'Machine gunner', 'Belt-fed fire that mows down infantry.',
      { hp: 150, speed: 2.3, attack: gun(7, 6.5, 0.35), bonus: { infantry: 200, cavalry: 150, armor: 10 }, cost: { food: 60, metal: 60 } }],
    [EntityKind.Bowman, EntityKind.AntiTank, 'Anti-tank team', 'Recoilless launchers built to kill armor.',
      { hp: 160, attack: gun(40, 6.5, 2.4, 'shell', 22), bonus: { armor: 400, infantry: 40, ranged: 40, building: 60 }, cost: { food: 60, metal: 80 } }],
    [EntityKind.Bowman, EntityKind.MissileTeam, 'Missile team', 'Guided missiles that outrange tank guns and down aircraft.',
      { hp: 180, antiAir: true, attack: gun(55, 8, 2.6, 'shell', 26), bonus: { armor: 400, air: 200, infantry: 40, ranged: 40, building: 60 }, cost: { food: 70, metal: 100, oil: 20 } }],
    // Cavalry: last horse units
    [EntityKind.Rider, EntityKind.Horseman, 'Horseman', 'Armored cavalry raiders.'],
    [EntityKind.Rider, EntityKind.Knight, 'Knight', 'Heavy shock cavalry.'],
    [EntityKind.Rider, EntityKind.Cuirassier, 'Cuirassier', 'Breastplated cavalry with sabres and pistols.'],
    [EntityKind.Rider, EntityKind.Dragoon, 'Dragoon', 'Mounted infantry with carbines.',
      { hp: 230, attack: gun(17, 3.5, 1.4), cost: { food: 90, metal: 70 } }],
    // Siege: catapults into artillery
    [EntityKind.Catapult, EntityKind.Trebuchet, 'Trebuchet', 'Counterweight siege engine with long reach.'],
    [EntityKind.Catapult, EntityKind.Bombard, 'Bombard', 'Early cannon that shatters walls.'],
    [EntityKind.Catapult, EntityKind.Cannon, 'Cannon', 'Field cannon on a horse-drawn carriage.',
      { hp: 220, speed: 1.9, attack: gun(70, 9, 3.6, 'shell', 14), cost: { timber: 140, metal: 120 } }],
    [EntityKind.Catapult, EntityKind.FieldGun, 'Field gun', 'Quick-firing artillery with explosive shells.',
      { hp: 260, speed: 2.2, attack: gun(90, 10, 3.2, 'shell', 18), cost: { timber: 120, metal: 150, oil: 40 } }],
    [EntityKind.Catapult, EntityKind.Howitzer, 'Howitzer', 'Heavy guns that flatten fortifications.',
      { hp: 300, speed: 2.4, attack: gun(120, 12, 3.4, 'shell', 20), cost: { metal: 200, oil: 80 } }],
    [EntityKind.Catapult, EntityKind.RocketArtillery, 'Rocket artillery', 'Truck-mounted rocket salvoes.',
      { hp: 320, speed: 3.4, attack: gun(150, 12, 4, 'shell', 26), cost: { metal: 220, oil: 120 } }],
    // Navy
    [EntityKind.Galley, EntityKind.WarGalley, 'War galley', 'Bigger galley with a bronze ram and archers.'],
    [EntityKind.Galley, EntityKind.Galleon, 'Galleon', 'Ocean-going ship with broadside cannon.',
      { hp: 520, speed: 3.4, attack: gun(30, 7, 2.6, 'shell', 14), cost: { timber: 180, metal: 80 } }],
    [EntityKind.Galley, EntityKind.Frigate, 'Frigate', 'Fast three-master with long guns.',
      { hp: 640, speed: 4, attack: gun(38, 8, 2.4, 'shell', 16), cost: { timber: 200, metal: 110 } }],
    [EntityKind.Galley, EntityKind.Ironclad, 'Ironclad', 'Steam-driven armored warship.',
      { hp: 900, speed: 3.6, attack: gun(52, 9, 2.6, 'shell', 20), cost: { timber: 120, metal: 200, oil: 60 } }],
    [EntityKind.Galley, EntityKind.Destroyer, 'Destroyer', 'Fast escort with quick-firing guns.',
      { hp: 1100, speed: 4.6, antiAir: true, attack: gun(60, 10, 2.0, 'shell', 26), cost: { metal: 240, oil: 120 } }],
    [EntityKind.Galley, EntityKind.Cruiser, 'Missile cruiser', 'Guided missiles over the horizon.',
      { hp: 1400, speed: 4.4, antiAir: true, attack: gun(80, 12, 2.4, 'shell', 30), cost: { metal: 300, oil: 180 } }],
    // Air
    [EntityKind.Biplane, EntityKind.Fighter, 'Fighter', 'Monoplane fighter with cannon.',
      { hp: 300, speed: 11, fuel: 45, attack: gun(26, 3, 0.9, 'shot', 40), cost: { metal: 140, oil: 80 } }],
    [EntityKind.Biplane, EntityKind.JetFighter, 'Jet fighter', 'Supersonic interceptor with air-to-air missiles.',
      { hp: 380, speed: 15, fuel: 50, attack: gun(38, 4, 0.9, 'shell', 50), cost: { metal: 180, oil: 120 } }],
    [EntityKind.Bomber, EntityKind.HeavyBomber, 'Heavy bomber', 'Four engines and a huge bomb load.',
      { hp: 600, speed: 7.5, fuel: 60, attack: gun(170, 2, 5, 'shell', 12), cost: { metal: 220, oil: 140 } }],
    [EntityKind.Bomber, EntityKind.StealthBomber, 'Stealth bomber', 'Hard to see, hard to stop.',
      { hp: 700, speed: 9, fuel: 70, sight: 12, attack: gun(220, 2, 5, 'shell', 14), cost: { metal: 280, oil: 180 } }],
    [EntityKind.Gunship, EntityKind.AttackHelicopter, 'Attack helicopter', 'Guided missiles against armor.',
      { hp: 500, speed: 7, attack: gun(36, 6, 1.3, 'shell', 30), cost: { metal: 200, oil: 120 } }],
    [EntityKind.AAGun, EntityKind.MobileSAM, 'Mobile SAM', 'Radar-guided missiles that clear the sky.',
      { hp: 420, speed: 3.6, attack: gun(60, 12, 1.4, 'shell', 40), cost: { metal: 200, oil: 100 } }],
    // Armor
    [EntityKind.ArmoredCar, EntityKind.Tank, 'Tank', 'Tracked armor with a turret gun.',
      { hp: 680, speed: 3.6, radius: 0.6, attack: gun(40, 6, 2.0, 'shell', 26), cost: { metal: 180, oil: 120 } }],
    [EntityKind.ArmoredCar, EntityKind.BattleTank, 'Main battle tank', 'Composite armor and a stabilized gun.',
      { hp: 950, speed: 3.9, radius: 0.62, attack: gun(55, 7, 1.8, 'shell', 30), cost: { metal: 230, oil: 160 } }],
  ];
  const out: Record<number, EntityDef> = {};
  const count: Record<string, number> = {};
  for (const [baseKind, kind, name, blurb, over] of tiers) {
    const base = BASE_UNITS[baseKind];
    count[base.line!] = (count[base.line!] ?? 0) + 1;
    const tier = count[base.line!];
    const k = 1 + 0.22 * tier;
    const cost: Cost = {};
    for (const [r, v] of Object.entries(base.cost)) (cost as Record<string, number>)[r] = Math.round((v as number) * (1 + 0.15 * tier));
    out[kind] = {
      ...base,
      kind, name, tier, look: tier,
      hp: Math.round(base.hp * k),
      cost,
      minAge: (base.minAge ?? 0) + tier,
      attack: base.attack && {
        ...base.attack,
        damage: Math.round(base.attack.damage * k),
        range: base.attack.range >= 1 ? base.attack.range + tier * 0.5 : base.attack.range,
        missile: kind === EntityKind.Musketeer ? 'shot' : kind === EntityKind.Bombard ? 'shell' : base.attack.missile,
        projectile: kind === EntityKind.Musketeer ? 30 : kind === EntityKind.Bombard ? 12 : base.attack.projectile,
      },
      ...over,
      desc: `${blurb} ${base.desc.split('. ').slice(1).join('. ')}`.trim(),
    };
  }
  return out;
}

/**
 * Collision radii sized to the drawn models, so big units (horses, guns,
 * vehicles, ships) keep their distance instead of overlapping. Upgrades of a
 * line share the line's footprint.
 */
const BODY_RADIUS: Partial<Record<EntityKind, number>> = {
  [EntityKind.Scout]: 0.48, [EntityKind.Rider]: 0.48, [EntityKind.Horseman]: 0.48, [EntityKind.Knight]: 0.5,
  [EntityKind.Cuirassier]: 0.5, [EntityKind.Dragoon]: 0.5,
  [EntityKind.Catapult]: 0.52, [EntityKind.Trebuchet]: 0.55, [EntityKind.Bombard]: 0.5, [EntityKind.Cannon]: 0.5,
  [EntityKind.FieldGun]: 0.52, [EntityKind.Howitzer]: 0.55, [EntityKind.RocketArtillery]: 0.55,
  [EntityKind.ArmoredCar]: 0.55, [EntityKind.Tank]: 0.62, [EntityKind.BattleTank]: 0.66,
  [EntityKind.AAGun]: 0.5, [EntityKind.MobileSAM]: 0.52,
  [EntityKind.Transport]: 0.8, [EntityKind.Galley]: 0.8, [EntityKind.WarGalley]: 0.85, [EntityKind.Galleon]: 0.9,
  [EntityKind.Frigate]: 0.95, [EntityKind.Ironclad]: 0.95, [EntityKind.Destroyer]: 1.0, [EntityKind.Cruiser]: 1.05,
};
for (const [k, r] of Object.entries(BODY_RADIUS)) if (ENTITY_DEFS[Number(k) as EntityKind]) ENTITY_DEFS[Number(k) as EntityKind].radius = r!;

/** Citizen shortcuts stay fixed as buildings unlock. The remaining slots hold
 * wonders, age-specific air defence and Stop or Back. */
export const CITIZEN_BUILDS: [string, EntityKind][] = [
  ['Q', EntityKind.Farm], ['W', EntityKind.WoodCamp], ['E', EntityKind.Mine],
  ['R', EntityKind.OilWell], ['T', EntityKind.Market], ['Y', EntityKind.Library],
  ['A', EntityKind.Barracks], ['S', EntityKind.Stable], ['D', EntityKind.SiegeWorks],
  ['F', EntityKind.Factory], ['G', EntityKind.Dock], ['H', EntityKind.Airbase],
  ['Z', EntityKind.City], ['V', EntityKind.MissileSilo],
];

/**
 * The line a building's trainable `base` unit stands for in `age`: a retired line
 * hands over to its successor (cavalry → armor from the Industrial age).
 */
export function lineAt(base: EntityKind, age: number): UnitLine | undefined {
  const d = ENTITY_DEFS[base];
  if (d.line && d.lastAge !== undefined && age > d.lastAge && d.successor) return d.successor;
  return d.line;
}

/** Damage after the counter table, at least 1. */
export function counterDamage(attacker: EntityDef, target: EntityDef): number {
  const pct = attacker.bonus?.[target.armor] ?? COUNTERS[attacker.armor]?.[target.armor] ?? 100;
  return Math.max(1, Math.floor((attacker.attack!.damage * pct) / 100));
}

export const CITY_LIMIT_START = 2;

export function canAfford(res: ResourceBag, cost: Cost): boolean {
  for (const k in cost) if ((res as Record<string, number>)[k] < (cost as Record<string, number>)[k]) return false;
  return true;
}
