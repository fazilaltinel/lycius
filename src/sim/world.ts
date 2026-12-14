import { AIR_DEFENSES, airDefenseFor, canAfford, CITY_LIMIT_START, Cost, counterDamage, ENTITY_DEFS, EntityKind, FISH_FOOD, FOREST_RANGE, lineAt, SUPPLY_RANGE, UnitLine, WHALE_FOOD, WHALE_METAL } from '../data/entities';
import {
  BASE_CAPS, CAP_STEP, isTech, LIBRARY_LINES, LibraryLine, MAX_LINE_LEVEL, POP_BASE, POP_PER_MILITARY,
  SCIENCE_BUILD_PCT, scaleCost, techCost, TECHS,
} from '../data/tech';
import { RESOURCES, ResourceBag, START_RESOURCES, StartResources } from '../data/resources';
import { HOLD_SECONDS, Objective, PACT_RATE } from '../data/treaties';
import { DepositKind, MapSize, MapType, RARE_INCOME } from '../data/terrain';
import { BASE_PRICE, PRICE_DRIFT_EVERY, PRICE_MAX, PRICE_MIN, PRICE_STEP, sellPrice, TRADE_LOT, TRADE_RESOURCES, TradeResource } from '../data/market';
import { StampedCommand, Formation } from './commands';
import { FP, isqrt } from './fixed';
import { PassGrid } from './grid';
import { generateMap, MapData } from './mapgen';
import { FlowField, Pathfinder } from './pathfind';
import { Visibility } from './visibility';
import { checkPlacement, footprintRect, PlacementContext, snapBuilding } from './placement';
import { Territory } from './territory';
import { AiPlayer } from '../ai/ai';
import { computeMods, Mods } from '../data/bonuses';
import { Wildlife } from './wildlife';
import { ANIMALS, HUNTERS_PER_ANIMAL } from '../data/animals';
import { nextCityName } from '../data/cities';
import { nationId } from '../data/nations';
import { hash2 } from './rng';
import { armageddonLimit, EMBARGO_TICKS, isMissile, missileBlock, MISSILE_SHIELD, MissileSpec, missileSpec, rampedCost } from '../data/missiles';

export const TICK_HZ = 10;
export const MAX_ENTITIES = 4096;
/** Groups at least this large share one flow field instead of running A* per unit. */
export const FLOW_GROUP_MIN = 8;
const VIS_EVERY = 3;

export interface PlayerSetup {
  /** Multiplayer: the player's name (display only). */
  name?: string;
  nation: string;
  color: number;
  team: number;
  ai: boolean;
  difficulty?: Difficulty;
}

export type Difficulty = 'easy' | 'moderate' | 'hard' | 'tough';

export interface PlayerStats {
  unitsTrained: number;
  unitsLost: number;
  kills: number;
  buildingsBuilt: number;
  buildingsLost: number;
  buildingsRazed: number;
  citiesCaptured: number;
}

export interface GameSetup {
  seed: number;
  mapSize: MapSize;
  mapType: MapType;
  startResources: StartResources;
  /** Minutes; 0 or missing = no limit. At the limit the highest-scoring team wins. */
  timeLimit?: number;
  objective?: Objective;
  /** Single-player coaching, ignored by the simulation. */
  guided?: boolean;
  /** Relay-only seat excluded from the simulated player list. */
  observerSlot?: number;
  players: PlayerSetup[];
  /** Dev/testing: extra citizens per player. */
  devUnits?: number;
  /** Dev/testing: this many units of each line per player. */
  devArmy?: number;
  /** Dev/testing: start with one of each building (a model showcase). */
  devTown?: boolean;
  /** Dev/testing: every dev army marches on the map centre at once (stress test). */
  devBrawl?: boolean;
  /** Dev/testing: everyone starts in this age with every unit upgrade for it. */
  devAge?: number;
  /** Fog of war: normal; explored (terrain known, units hidden); revealed (everything visible to everyone). */
  mapVisibility?: 'normal' | 'explored' | 'revealed';
  /** Starting age for everyone (0 = Ancient … 7 = Information): upgrades and Library lines come with it. */
  startAge?: number;
  /** Nuclear weapons: allowed from this minute of the game (-1 = never; 0 or missing = from the start). */
  nukesAfter?: number;
  /**
   * How a nation falls: 'standard' when its captured capital is not retaken within three minutes,
   * 'sudden' the moment its capital is captured, 'cities' (and missing, as in older saves) once it
   * has no city left. Either way a nation with no city left is out.
   */
  elimination?: 'standard' | 'sudden' | 'cities';
  /** No attacks between enemies for this many minutes from the start (0 or missing = none). */
  peaceMinutes?: number;
}

export interface PlayerState {
  id: number;
  setup: PlayerSetup;
  res: ResourceBag;
  /** Fractional resources in 1/600 units (one tick of a per-minute rate). */
  resAcc: ResourceBag;
  /** Actual gather rate per minute after caps. */
  rates: ResourceBag;
  /** Uncapped gather rate per minute. */
  rawRates: ResourceBag;
  caps: Record<CappedResource, number>;
  cityLimit: number;
  age: number;
  /** Completed research ids, ascending. */
  techs: number[];
  levels: Record<LibraryLine, number>;
  /** Current unit kind for each upgrade line. */
  tiers: Record<UnitLine, EntityKind>;
  defeated: boolean;
  offers: number;
  sites: number;
  held: number;
  stats: PlayerStats;
  /** Nation and wonder modifiers. */
  mods: Mods;
  /** Nuclear missiles this player has fired (each makes the next dearer). */
  nukesFired: number;
  /** Tick until which this player's markets are under nuclear embargo (no trade, no wealth). */
  embargoUntil: number;
}


export type CappedResource = keyof typeof BASE_CAPS;

export const enum Task {
  None = 0,
  Build = 1,
  Gather = 2,
  /** Hunting a wild animal: target is an index into `wild.animals`. */
  Hunt = 3,
}

export const enum Order {
  None = 0,
  Move = 1,
  Attack = 2,
  AttackMove = 3,
}

/** Things the client should hear about (shots, deaths, captures, hits). */
export type SimEvent =
  | { t: 'shot'; missile: 'arrow' | 'stone' | 'shot' | 'shell'; owner: number; x: number; y: number; target: number; ticks: number; src: number; kind: EntityKind }
  | { t: 'hit'; target: number; owner: number; attackerOwner: number; x: number; y: number; melee?: boolean }
  | { t: 'death'; id: number; kind: number; owner: number; x: number; y: number }
  | { t: 'capture'; id: number; from: number; to: number; x: number; y: number }
  | { t: 'assimilated'; id: number; owner: number; x: number; y: number }
  | { t: 'trade'; owner: number; resource: TradeResource; buy: boolean; lots: number; wealth: number }
  | { t: 'attrition'; owner: number; x: number; y: number }
  | { t: 'tech'; owner: number; tech: number }
  | { t: 'defeat'; owner: number }
  | { t: 'capitalLost'; owner: number; by: number; city: number; ticks: number; x: number; y: number }
  | { t: 'capitalRetaken'; owner: number; city: number; x: number; y: number }
  | { t: 'victory'; team: number; reason: 'conquest' | 'score' | 'dominion' | 'wonders' }
  | { t: 'launch'; owner: number; x: number; y: number; tx: number; ty: number; ticks: number; missile: 'rocket' | 'cruise' | 'nuke' }
  | { t: 'nuke'; owner: number; x: number; y: number; radius: number }
  | { t: 'blast'; owner: number; x: number; y: number }
  | { t: 'intercept'; owner: number; shield: number; x: number; y: number }
  | { t: 'armageddon' }
  | { t: 'wonder'; owner: number; kind: number; x: number; y: number }
  | { t: 'hunted'; owner: number; kind: number; food: number; x: number; y: number }
  | { t: 'ruin'; owner: number; index: number; res: string; amount: number; x: number; y: number };

interface Projectile { attacker: number; attackerOwner: number; target: number; damage: number; ticks: number; siege: boolean }

/**
 * Attrition, as in the genre's classic: a small fixed loss of health every few
 * seconds in enemy land, doubling at Civic levels 2, 4 and 6 of the land's owner.
 */
export const ATTRITION_EVERY = 60;
export const ATTRITION_HP = [2, 4, 8, 16];
/** Extra attrition per age the land's owner is ahead of the unit's owner (percent). */
const ATTRITION_AGE_PCT = 25;
/** Idle units chase at most this far (tiles) from where they stood. */
const LEASH = 9;
/** A city drops to this share of HP (percent) when captured. */
const CAPTURE_HP_PCT = 30;
/** Standard elimination: ticks a nation has to retake its captured capital. */
export const CAPITAL_RETAKE_TICKS = 1800;
/** Ticks a captured city takes to join its new nation (2:13, as in the genre's classic). */
export const ASSIMILATE_TICKS = 1330;

/**
 * City health by age, in tenths of the base. Cities grow gently, so armies can still take them;
 * the capital has two and a half times as much and stays the hardest prize in every age (50
 * soldiers need about a minute for an undefended one).
 */
const CITY_HP_TENTHS = [10, 12, 15, 18, 22, 28, 40, 60];
/** A capital's health relative to a city's, in percent. */
const CAPITAL_HP_PCT = 250;

/** City health for its owner's age; a capital has two and a half times as much. */
export function cityHp(base: number, age: number, capital: boolean): number {
  const hp = Math.floor((base * CITY_HP_TENTHS[Math.max(0, Math.min(7, age))]) / 10);
  return capital ? Math.floor((hp * CAPITAL_HP_PCT) / 100) : hp;
}

/** City guns: damage in percent of the base, rising with the owner's age; a capital's hit twice as hard. */
export function cityGunPct(age: number, capital: boolean): number {
  return (100 + 80 * age) * (capital ? 2 : 1);
}

const zeroBag = (): ResourceBag => ({ food: 0, timber: 0, metal: 0, wealth: 0, knowledge: 0, oil: 0 });

/** Structure-of-arrays entity store (cheap to hash and to copy to the renderer). */
export class Entities {
  alive = new Uint8Array(MAX_ENTITIES);
  kind = new Uint16Array(MAX_ENTITIES);
  owner = new Int8Array(MAX_ENTITIES);
  x = new Int32Array(MAX_ENTITIES);
  y = new Int32Array(MAX_ENTITIES);
  /** Final destination (formation slot). */
  tx = new Int32Array(MAX_ENTITIES);
  ty = new Int32Array(MAX_ENTITIES);
  moving = new Uint8Array(MAX_ENTITIES);
  hp = new Int32Array(MAX_ENTITIES);
  /** Fixed-point distance per tick. */
  speed = new Int32Array(MAX_ENTITIES);
  /** Collision radius, fixed-point. 0 for buildings. */
  radius = new Int32Array(MAX_ENTITIES);
  pathIdx = new Int32Array(MAX_ENTITIES);
  stuck = new Uint16Array(MAX_ENTITIES);
  bestDist = new Int32Array(MAX_ENTITIES);
  repaths = new Uint8Array(MAX_ENTITIES);
  // --- economy
  /** 1 = construction finished. */
  built = new Uint8Array(MAX_ENTITIES);
  /** Construction progress in builder-ticks. */
  progress = new Int32Array(MAX_ENTITIES);
  task = new Uint8Array(MAX_ENTITIES);
  target = new Int32Array(MAX_ENTITIES);
  /** Work slot at the target building (gatherers). */
  slot = new Int8Array(MAX_ENTITIES);
  /** 1 = at the work site and working this tick. */
  working = new Uint8Array(MAX_ENTITIES);
  /** Working gatherers (buildings), recomputed each tick. */
  workers = new Uint8Array(MAX_ENTITIES);
  taskRetries = new Uint8Array(MAX_ENTITIES);
  trainProgress = new Int32Array(MAX_ENTITIES);
  rallyX = new Int32Array(MAX_ENTITIES);
  rallyY = new Int32Array(MAX_ENTITIES);
  hasRally = new Uint8Array(MAX_ENTITIES);
  // --- combat
  order = new Uint8Array(MAX_ENTITIES);
  attackTarget = new Int32Array(MAX_ENTITIES);
  cooldown = new Int16Array(MAX_ENTITIES);
  /** Where an idle unit stood when it started chasing (leash anchor). */
  guardX = new Int32Array(MAX_ENTITIES);
  guardY = new Int32Array(MAX_ENTITIES);
  /** Attack-move destination. */
  amX = new Int32Array(MAX_ENTITIES);
  amY = new Int32Array(MAX_ENTITIES);
  chaseTimer = new Uint8Array(MAX_ENTITIES);
  /** 1 while in range and swinging/shooting (for client animation). */
  attacking = new Uint8Array(MAX_ENTITIES);
  // --- transports
  /** 1 while carried inside a transport (off the map). */
  hidden = new Uint8Array(MAX_ENTITIES);
  /** Transport carrying this unit, or the transport this unit is walking to board. */
  carrier = new Int32Array(MAX_ENTITIES);
  // --- aircraft
  /** Fuel left, in ticks (planes only). */
  fuel = new Int32Array(MAX_ENTITIES);
  /** 1 while parked at an airbase (safe, refuelling). */
  landed = new Uint8Array(MAX_ENTITIES);
  /** 1 while flying home to refuel. */
  returning = new Uint8Array(MAX_ENTITIES);
  /**
   * How many times each id has been handed out. Ids of the dead are reused, so the screen tells a
   * new entity from an old one by this (it is not game state: it decides nothing).
   */
  gen = new Uint32Array(MAX_ENTITIES);
  /** Current steering waypoint (progress is measured against it, not the final goal). */
  wpx = new Int32Array(MAX_ENTITIES);
  wpy = new Int32Array(MAX_ENTITIES);
  count = 0; // high-water mark
  private free: number[] = [];

  spawn(kind: EntityKind, owner: number, x: number, y: number): number {
    // Lowest free id first, so spawn order is identical on every client.
    let id: number;
    if (this.free.length) {
      this.free.sort((a, b) => b - a);
      id = this.free.pop()!;
    } else id = this.count++;
    if (id >= MAX_ENTITIES) throw new Error('entity limit');
    this.gen[id]++;
    const def = ENTITY_DEFS[kind];
    this.alive[id] = 1;
    this.kind[id] = kind;
    this.owner[id] = owner;
    this.x[id] = this.tx[id] = x;
    this.y[id] = this.ty[id] = y;
    this.moving[id] = 0;
    this.hp[id] = def.hp;
    this.speed[id] = Math.round((def.speed * FP) / TICK_HZ);
    this.radius[id] = def.building ? 0 : Math.round(def.radius * FP);
    this.pathIdx[id] = 0;
    this.stuck[id] = 0;
    this.built[id] = 1;
    this.progress[id] = 0;
    this.task[id] = Task.None;
    this.target[id] = -1;
    this.slot[id] = -1;
    this.working[id] = 0;
    this.workers[id] = 0;
    this.taskRetries[id] = 0;
    this.trainProgress[id] = 0;
    this.hasRally[id] = 0;
    this.order[id] = 0;
    this.attackTarget[id] = -1;
    this.cooldown[id] = 0;
    this.guardX[id] = x;
    this.guardY[id] = y;
    this.chaseTimer[id] = 0;
    this.attacking[id] = 0;
    this.hidden[id] = 0;
    this.carrier[id] = -1;
    this.fuel[id] = Math.round((def.fuel ?? 0) * TICK_HZ);
    this.landed[id] = 0;
    this.returning[id] = 0;
    return id;
  }

  remove(id: number): void {
    this.alive[id] = 0;
    this.moving[id] = 0;
    this.free.push(id);
  }
}

interface Waypoint { x: number; y: number }
interface QueuedMove extends Waypoint { pace: number }

export class World {
  tick = 0;
  readonly map: MapData;
  readonly players: PlayerState[];
  readonly ents = new Entities();
  readonly grid: PassGrid;
  /** Passability for ships. */
  readonly waterGrid: PassGrid;
  private waterPathfinder: Pathfinder;
  /** Units carried by each transport. */
  readonly cargo = new Map<number, number[]>();
  /** Transports ordered to land their cargo at a shore point. */
  private unloadAt = new Map<number, Waypoint>();
  private unloadTries = new Map<number, number>();
  readonly vis: Visibility;
  private pathfinder: Pathfinder;
  private paths = new Map<number, number[]>();
  private flows = new Map<number, FlowField>();
  private orders = new Map<number, QueuedMove[]>();
  readonly territory: Territory;
  /** Training queues of buildings (entity kinds). */
  readonly trainQueues = new Map<number, number[]>();
  /** Fishing boat → the fish or whale deposit (index) it has claimed. */
  readonly fishing = new Map<number, number>();
  /** Ruins (deposit indices) already collected. */
  readonly ruinsTaken = new Set<number>();
  /** Market prices per lot of 100, in wealth, shared by every player (TRADE_RESOURCES order). */
  readonly prices: number[] = TRADE_RESOURCES.map(() => BASE_PRICE);
  /** Each player's capital (their starting city), or -1 once it is lost. */
  readonly capitals: number[] = [];
  /** Standard elimination: a player's captured capital and the tick by which it must be retaken (null: none). */
  readonly capitalLost: ({ city: number; until: number } | null)[] = [];
  /** Captured cities still assimilating: ticks left. No borders, guns or training, and no recapture, until done. */
  readonly assimilating = new Map<number, number>();
  /** Rare resources inside each player's borders, refreshed when borders change. */
  private rareCache = { version: -1, owner: [] as number[] };
  /** City names by entity id; a city keeps its name when captured. */
  readonly cityNames = new Map<number, string>();
  /** Cities each player has founded (for the capital and the name roll). */
  private founded: number[] = [];
  /** Standing spots at the forest edge for each woodcutter's camp. */
  private campSpots = new Map<number, number[]>();
  readonly placement: PlacementContext;
  private projectiles: Projectile[] = [];
  /** Computer players, run inside the sim so every client computes the same orders. */
  private brains: AiPlayer[] = [];
  /** AI commands issued this tick, applied next tick. */
  private aiPending: StampedCommand[] = [];
  /** Winning team once the game is decided, else -1 (-2 after armageddon). */
  winnerTeam = -1;
  /** Missiles stored in each silo. */
  readonly nukes = new Map<number, number>();
  private strikes: { owner: number; x: number; y: number; ticks: number; spec: MissileSpec }[] = [];
  /** Conventional missiles stored in each silo. */
  readonly rockets = new Map<number, number>();
  /** Nuclear launches so far; at DOOMSDAY_LIMIT the world ends and nobody wins. */
  doomsday = 0;
  /** Events produced since the last drain (read by the worker). */
  events: SimEvent[] = [];
  // spatial hash (1 tile cells) rebuilt every tick for separation
  private cellHead: Int32Array;
  private cellNext = new Int32Array(MAX_ENTITIES);

  /** Neutral animal herds (hunted for food). */
  readonly wild: Wildlife;

  constructor(readonly setup: GameSetup) {
    this.map = generateMap({
      seed: setup.seed,
      size: setup.mapSize,
      type: setup.mapType,
      players: setup.players.length,
      teams: setup.players.map((p) => p.team),
    });
    this.grid = new PassGrid(this.map);
    this.pathfinder = new Pathfinder(this.grid);
    this.waterGrid = new PassGrid(this.map, 'water');
    this.waterPathfinder = new Pathfinder(this.waterGrid);
    this.wild = new Wildlife(this.map, this.grid, setup.seed);
    this.vis = new Visibility(this.map.size, setup.players.length);
    this.cellHead = new Int32Array(this.map.size * this.map.size);
    this.territory = new Territory(this.map.size);
    this.placement = {
      map: this.map,
      occupied: (tx, ty) => this.grid.occupied(tx, ty),
      territoryOwner: (tx, ty) => this.territory.ownerAt(tx, ty),
      buildings: () => {
        const out: { kind: number; owner: number; x: number; y: number }[] = [];
        const e = this.ents;
        for (let i = 0; i < e.count; i++) {
          if (e.alive[i] && ENTITY_DEFS[e.kind[i]].building) out.push({ kind: e.kind[i], owner: e.owner[i], x: e.x[i] / FP, y: e.y[i] / FP });
        }
        return out;
      },
    };
    this.players = setup.players.map((p, id) => ({
      id,
      setup: p,
      res: { ...START_RESOURCES[setup.startResources] },
      resAcc: zeroBag(),
      rates: zeroBag(),
      rawRates: zeroBag(),
      caps: { ...BASE_CAPS },
      cityLimit: CITY_LIMIT_START,
      age: 0,
      mods: computeMods(p.nation, [], p.ai ? p.difficulty : undefined),
      techs: [],
      levels: { military: 0, civic: 0, commerce: 0, science: 0 },
      defeated: false,
      nukesFired: 0,
      embargoUntil: 0,
      offers: 0, sites: 0, held: 0,
      stats: { unitsTrained: 0, unitsLost: 0, kills: 0, buildingsBuilt: 0, buildingsLost: 0, buildingsRazed: 0, citiesCaptured: 0 },
      tiers: { heavy: EntityKind.Spearman, ranged: EntityKind.Bowman, cavalry: EntityKind.Rider, siege: EntityKind.Catapult, armor: EntityKind.ArmoredCar, naval: EntityKind.Galley, fighter: EntityKind.Biplane, bomber: EntityKind.Bomber, heli: EntityKind.Gunship, antiair: EntityKind.AAGun },
    }));
    for (const p of this.players) this.applyMods(p.id);
    this.map.starts.forEach((s, pid) => {
      // Even footprint: anchor on a tile corner so the model centers on its footprint.
      const cx = s.x * FP;
      const cy = s.y * FP;
      this.capitals[pid] = this.spawnAt(EntityKind.City, pid, cx, cy);
      const offsets: [number, number][] = [[-4, 3], [-2, 4], [0, 4.5], [2, 4], [4, 3]];
      offsets.forEach(([ox, oy]) => this.spawnAt(EntityKind.Citizen, pid, cx + ox * FP, cy + oy * FP));
      this.spawnAt(EntityKind.Scout, pid, cx + 5 * FP, cy - 2 * FP);
      const pl = this.players[pid];
      const startAge = Math.max(0, Math.min(7, setup.startAge ?? setup.devAge ?? 0));
      if (startAge) {
        pl.age = startAge;
        // Starting later means the Library lines of the earlier ages are already researched.
        for (const line of LIBRARY_LINES) {
          for (let lvl = 1; lvl <= startAge; lvl++) {
            const id = 2000 + LIBRARY_LINES.indexOf(line) * 10 + lvl;
            if (!pl.techs.includes(id)) pl.techs.push(id);
          }
          pl.levels[line] = startAge;
        }
        for (let a = 1; a <= startAge; a++) pl.techs.push(1000 + a);
        pl.techs.sort((x, y) => x - y);
        this.applyMods(pid);
        for (const line of Object.keys(pl.tiers) as UnitLine[]) {
          let best: EntityKind | null = null;
          for (const d of Object.values(ENTITY_DEFS)) {
            if (d.line === line && (d.minAge ?? 0) <= pl.age && (best === null || (d.tier ?? 0) > (ENTITY_DEFS[best].tier ?? 0))) best = d.kind;
          }
          if (best !== null) pl.tiers[line] = best;
        }
      }
      const lines: UnitLine[] = pl.age >= 6 ? ['heavy', 'ranged', 'armor', 'siege', 'antiair', 'heli', 'fighter', 'bomber']
        : pl.age >= 5 ? ['heavy', 'ranged', 'armor', 'siege', 'antiair', 'fighter', 'bomber']
        : pl.age >= 1 ? ['heavy', 'ranged', 'cavalry', 'siege'] : ['heavy', 'ranged', 'cavalry'];
      const army = lines.map((l) => pl.tiers[l]);
      // Planes need somewhere to park.
      let base = -1;
      if ((setup.devArmy ?? 0) > 0 && pl.age >= 5) {
        const f = this.grid.nearestFree(s.x + 8, s.y - 9);
        if (f) base = this.spawnAt(EntityKind.Airbase, pid, f[0] * FP + FP / 2, f[1] * FP + FP / 2, true);
      }
      const brawlers: number[] = [];
      for (let k = 0; k < (setup.devArmy ?? 0) * army.length; k++) {
        const u = this.spawnAt(army[k % army.length], pid, cx + ((k % 9) - 4) * FP, cy - (6 + Math.floor(k / 9)) * FP);
        const d = ENTITY_DEFS[army[k % army.length]];
        if (d.air && !d.heli && base >= 0) this.park(u, base);
        else brawlers.push(u);
      }
      if (setup.devBrawl && brawlers.length) {
        const c = (this.map.size / 2) * FP;
        this.aiPending.push({ tick: 1, player: pid, cmd: { type: 'attackMove', ids: brawlers, x: c, y: c } });
      }
      if (setup.devTown) {
        const kinds = [EntityKind.Barracks, EntityKind.Stable, EntityKind.Library, EntityKind.Market, EntityKind.SiegeWorks, EntityKind.Farm,
          EntityKind.WoodCamp, EntityKind.Mine, EntityKind.Factory, EntityKind.OilWell, EntityKind.Airbase, EntityKind.MissileSilo];
        kinds.forEach((k, j) => this.spawnAt(k, pid, cx + ((j % 4) * 5 - 7) * FP, cy + (7 + Math.floor(j / 4) * 5) * FP, true));
        // Two more cities so roads can be seen (dev only; may overlap scenery).
        for (const [ox, oy] of [[20, -6], [-18, -10]]) {
          const tx = s.x + ox, ty = s.y + oy;
          if (tx > 4 && ty > 4 && tx < this.map.size - 4 && ty < this.map.size - 4 && !this.grid.blocked(tx, ty)) this.spawnAt(EntityKind.City, pid, tx * FP, ty * FP, true);
        }
        // Ships in open water: tiles with water two tiles around them, spread out.
        const S = this.map.size;
        const open = (tx: number, ty: number) => {
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (this.waterGrid.blocked(tx + dx, ty + dy)) return false;
          return true;
        };
        const ships = [EntityKind.Galleon, EntityKind.Frigate, EntityKind.Galley, EntityKind.WarGalley, EntityKind.Transport, EntityKind.Destroyer];
        const placed: [number, number][] = [];
        for (let r = 2; r < 40 && placed.length < ships.length; r++) {
          for (let dy = -r; dy <= r && placed.length < ships.length; dy++) for (let dx = -r; dx <= r && placed.length < ships.length; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const tx = s.x + dx, ty = s.y + dy;
            if (tx < 2 || ty < 2 || tx >= S - 2 || ty >= S - 2 || !open(tx, ty)) continue;
            if (placed.some(([x, y]) => (x - tx) ** 2 + (y - ty) ** 2 < 9)) continue;
            placed.push([tx, ty]);
            this.spawnAt(ships[placed.length - 1], pid, tx * FP + FP / 2, ty * FP + FP / 2);
          }
        }
      }
      for (let k = 0; k < (setup.devUnits ?? 0); k++) {
        this.spawnAt(EntityKind.Citizen, pid, cx + ((k % 8) - 4) * FP, cy + (6 + Math.floor(k / 8)) * FP);
      }
    });
    // Starting cities: full health for their age, and double for the capital.
    for (let i = 0; i < this.ents.count; i++) if (this.ents.alive[i] && this.ents.kind[i] === EntityKind.City) this.ents.hp[i] = this.maxHp(i);
    this.recomputeTerritory();
    this.updateVisibility();
    setup.players.forEach((p, id) => { if (p.ai) this.brains.push(new AiPlayer(this, id, p.difficulty ?? 'moderate')); });
  }

  /** Players without cities are out; the last team standing wins. */
  private checkElimination(): void {
    for (const p of this.players) {
      if (p.defeated || this.cityCount(p.id) > 0) continue;
      p.defeated = true;
      const e = this.ents;
      for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === p.id) this.kill(i, -1);
      this.events.push({ t: 'defeat', owner: p.id });
    }
    const teams = new Set(this.players.filter((p) => !p.defeated).map((p) => p.setup.team));
    if (teams.size <= 1 && this.players.length > 1) {
      this.winnerTeam = teams.size === 1 ? [...teams][0] : 0;
      this.events.push({ t: 'victory', team: this.winnerTeam, reason: 'conquest' });
    }
  }

  /** A new city's name: the founder's capital first, then a seeded pick from their list. */
  private nameCity(id: number, owner: number) {
    const n = this.founded[owner] ?? 0;
    this.founded[owner] = n + 1;
    const roll = Math.floor(hash2(owner, n, this.setup.seed) * 1e6);
    const nation = nationId(this.setup.players[owner]?.nation ?? 'tauria');
    this.cityNames.set(id, nextCityName(nation, new Set(this.cityNames.values()), n === 0, roll));
  }

  spawnAt(kind: EntityKind, owner: number, x: number, y: number, built = true): number {
    const def = ENTITY_DEFS[kind];
    const g = def.naval ? this.waterGrid : this.grid;
    if (!def.building && !def.air && g.blockedFp(x, y)) {
      const f = g.nearestFree(Math.floor(x / FP), Math.floor(y / FP));
      if (f) { x = f[0] * FP + FP / 2; y = f[1] * FP + FP / 2; }
    }
    const id = this.ents.spawn(kind, owner, x, y);
    if (kind === EntityKind.City && owner >= 0) { this.nameCity(id, owner); if (built) this.ents.hp[id] = this.maxHp(id); }
    if (def.line && owner >= 0) {
      const pct = this.players[owner].mods.lineSpeedPct[def.line];
      if (pct) this.ents.speed[id] = Math.round((def.speed * FP * pct) / (TICK_HZ * 100));
    }
    if (def.building) {
      const blocks = kind !== EntityKind.Farm;
      // Platforms stand at sea: they block ships, not land units.
      (def.placement === 'onSeaOil' ? this.waterGrid : this.grid).stampBuilding(x, y, def.footprint, 1, blocks);
      if (!built) {
        this.ents.built[id] = 0;
        this.ents.hp[id] = Math.max(1, Math.floor(def.hp / 10));
      }
      if (blocks && def.placement !== 'onSeaOil') this.evictUnits(id);
    }
    return id;
  }

  /** Move units out of a freshly placed blocking footprint. */
  private evictUnits(b: number) {
    const e = this.ents;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.radius[i] === 0 || e.hidden[i] || ENTITY_DEFS[e.kind[i]].naval || ENTITY_DEFS[e.kind[i]].air || !this.grid.blockedFp(e.x[i], e.y[i])) continue;
      const f = this.grid.nearestFree(Math.floor(e.x[i] / FP), Math.floor(e.y[i] / FP));
      if (f) { e.x[i] = f[0] * FP + FP / 2; e.y[i] = f[1] * FP + FP / 2; }
    }
    void b;
  }

  recomputeTerritory() {
    const e = this.ents;
    const cities = [];
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || !e.built[i]) continue;
      const def = ENTITY_DEFS[e.kind[i]];
      if (!def.border || this.assimilating.has(i)) continue;
      const civic = this.players[e.owner[i]].levels.civic;
      cities.push({ id: i, owner: e.owner[i], tx: Math.floor(e.x[i] / FP), ty: Math.floor(e.y[i] / FP), radius: def.border + civic + this.players[e.owner[i]].mods.borderBonus });
    }
    this.territory.recompute(cities);
  }

  /** Full health. Cities grow with their owner's age and the capital has double; everything else has its kind's fixed health. */
  maxHp(i: number): number {
    const e = this.ents;
    const def = ENTITY_DEFS[e.kind[i]];
    if (e.kind[i] !== EntityKind.City || e.owner[i] < 0) return def.hp;
    return cityHp(def.hp, this.players[e.owner[i]].age, this.capitals[e.owner[i]] === i);
  }

  cityCount(player: number): number {
    const e = this.ents;
    let n = 0;
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === player && e.kind[i] === EntityKind.City) n++;
    return n;
  }

  private pay(player: number, cost: Cost): boolean {
    const p = this.players[player];
    if (!canAfford(p.res, cost)) return false;
    for (const k in cost) (p.res as Record<string, number>)[k] -= (cost as Record<string, number>)[k];
    return true;
  }

  private refund(player: number, cost: Cost) {
    const p = this.players[player];
    for (const k in cost) (p.res as Record<string, number>)[k] += (cost as Record<string, number>)[k];
  }

  private shapedSlots(ids: number[], x: number, y: number, formation: Formation, queued: boolean): Waypoint[] {
    const e = this.ents;
    // A queued turn faces along its own leg, even when issued at the start of the march.
    const origins = queued ? ids.map(id => this.orders.get(id)?.at(-1) ??
      (e.moving[id] ? { x: e.tx[id], y: e.ty[id] } : undefined)) : undefined;
    const fromX = (i: number) => origins?.[i]?.x ?? e.x[ids[i]];
    const fromY = (i: number) => origins?.[i]?.y ?? e.y[ids[i]];
    let cx = 0, cy = 0;
    for (let i = 0; i < ids.length; i++) { cx += fromX(i); cy += fromY(i); }
    cx = Math.trunc(cx / ids.length); cy = Math.trunc(cy / ids.length);
    let dx = x - cx, dy = y - cy;
    let len = isqrt(dx * dx + dy * dy);
    if (len < FP) { dx = 0; dy = -FP; len = FP; }
    const fx = Math.trunc((dx * FP) / len), fy = Math.trunc((dy * FP) / len); // forward, |f| = FP
    const rx = -fy, ry = fx; // right
    const role = (id: number) => {
      const a = ENTITY_DEFS[e.kind[id]].armor;
      return a === 'infantry' || a === 'armor' ? 0 : a === 'ranged' ? 1 : a === 'cavalry' ? 2 : a === 'siege' ? 3 : 4;
    };
    const groups: number[][] = [[], [], [], [], []];
    for (const id of ids) groups[role(id)].push(id);
    // Fixed-point slot positions: u to the right, v forward; tagged with the role they take.
    const local: [number, number, number][] = [];
    const half = FP >> 1;
    if (formation === 'line' || formation === 'column' || formation === 'wedge') {
      const W = formation === 'column' ? 3 : Math.max(4, Math.min(16, isqrt(ids.length * 3 - 1) + 1));
      const ranks: [number, number[]][] = [];
      // With cavalry alone there is no infantry centre to leave open.
      const wings = formation === 'line' && groups[2].length < ids.length;
      const order = wings ? [0, 1, 3, 4] : [0, 2, 1, 3, 4];
      for (const r of order) for (let k = 0; k < groups[r].length; k += W) ranks.push([r, groups[r].slice(k, k + W)]);
      ranks.forEach(([r, row], i) => {
        const v = (ranks.length - 1 - 2 * i) * half;
        row.forEach((_, k) => {
          const u = (2 * k - row.length + 1) * half;
          local.push([u, formation === 'wedge' ? v + (W >> 1) * half - Math.abs(u) : v, r]);
        });
      });
      if (wings) {
        // Cavalry on both wings, level with the front ranks.
        const front = (ranks.length - 1) * half;
        groups[2].forEach((_, i) => {
          const side = i % 2 ? 1 : -1, idx = Math.floor(i / 2);
          // Wings have six fifths of the normal spacing.
          const u = Math.trunc(((W + 2 + (idx % 2) * 2) * FP * 3 + 2) / 5);
          const depth = Math.trunc(((idx >> 1) * FP * 6 + 2) / 5);
          local.push([side * u, front - depth, 2]);
        });
      }
    } else {
      // Box: a square; the rim holds melee and cavalry, the inside ranged, siege and the rest.
      const outer = groups[0].length + groups[2].length;
      const L = Math.max(3, isqrt(ids.length - 1) + 1);
      const rim: [number, number][] = [], inside: [number, number][] = [];
      for (let j = 0; j < L; j++) for (let i = 0; i < L; i++) {
        const p: [number, number] = [(2 * i - L + 1) * half, (L - 1 - 2 * j) * half];
        (i === 0 || j === 0 || i === L - 1 || j === L - 1 ? rim : inside).push(p);
      }
      const outerRoles = [0, 2], innerRoles = [1, 3, 4];
      const rimTake = Math.min(rim.length, outer);
      let ri = 0, ii = 0;
      for (const r of outerRoles) for (let k = 0; k < groups[r].length; k++) {
        const p = ri < rimTake ? rim[ri++] : inside[ii++] ?? rim[ri++];
        local.push([p[0], p[1], r]);
      }
      for (const r of innerRoles) for (let k = 0; k < groups[r].length; k++) {
        const p = ii < inside.length ? inside[ii++] : rim[ri++];
        local.push([p[0], p[1], r]);
      }
    }
    const toWorld = (u: number, v: number): Waypoint => ({
      x: x + Math.trunc((rx * u + fx * v) / FP),
      y: y + Math.trunc((ry * u + fy * v) / FP),
    });
    // Within each role, match units to slots left-to-right (by their sideways position), so lines do not cross.
    const out: Waypoint[] = new Array(ids.length);
    const across = (px: number, py: number) => Math.trunc(((px - cx) * rx + (py - cy) * ry) / FP);
    for (let r = 0; r < 5; r++) {
      const units = ids.map((_, i) => i).filter((i) => role(ids[i]) === r)
        .sort((a, b) => across(fromX(a), fromY(a)) - across(fromX(b), fromY(b)) || ids[a] - ids[b]);
      const slots = local.filter((s) => s[2] === r).sort((a, b) => a[0] - b[0] || b[1] - a[1]);
      units.forEach((ui, k) => { const s = slots[k] ?? slots[slots.length - 1]; out[ui] = toWorld(s[0], s[1]); });
    }
    return out;
  }

  /** Advance one tick. Commands must already be sorted deterministically. */
  step(cmds: StampedCommand[]): void {
    if (this.winnerTeam !== -1) return;
    const ai = this.aiPending;
    this.aiPending = [];
    for (const c of cmds) this.safeApply(c);
    for (const c of ai) this.safeApply(c);
    this.paceSystem();
    this.taskSystem();
    this.transportSystem();
    this.buildHash();
    this.combatSystem();
    this.projectileSystem();
    this.moveSystem();
    this.airSystem();
    this.separationSystem();
    this.productionSystem();
    this.wild.step();
    this.trainingSystem();
    if (this.tick % ATTRITION_EVERY === 0) this.attritionSystem();
    this.assimilationSystem();
    // Market prices drift back toward the base.
    if (this.tick % PRICE_DRIFT_EVERY === 0) for (let r = 0; r < this.prices.length; r++) this.prices[r] += Math.sign(BASE_PRICE - this.prices[r]);
    this.tick++;
    if (this.tick % VIS_EVERY === 0) this.updateVisibility();
    this.strikeSystem();
    if (this.tick % 20 === 0) this.checkElimination();
    if (this.setup.objective && this.setup.objective !== 'off' && this.tick % TICK_HZ === 0 && this.winnerTeam === -1) this.checkObjective();
    if (this.setup.timeLimit && this.tick === this.setup.timeLimit * 60 * TICK_HZ && this.winnerTeam === -1) this.endOnScore();
    for (const b of this.brains) b.tick(this.tick, (cmd) => this.aiPending.push({ tick: this.tick + 1, player: b.player, cmd }));
  }

  /**
   * Apply a command, ignoring one that is malformed. In multiplayer, commands
   * come from other machines; a bad one fails the same way everywhere, so
   * skipping it keeps every game identical instead of crashing them all.
   */
  private safeApply(c: StampedCommand): void {
    try {
      this.apply(c);
    } catch {
      // Malformed command: ignored on every machine alike.
    }
  }

  private apply(c: StampedCommand): void {
    const e = this.ents;
    const cmd = c.cmd;
    const owned = (id: number) =>
      Number.isInteger(id) && id >= 0 && id < e.count && e.alive[id] === 1 && e.owner[id] === c.player && !ENTITY_DEFS[e.kind[id]].building;
    switch (cmd.type) {
      case 'move': {
        const all = [...new Set(cmd.ids.filter(owned))].sort((a, b) => a - b);
        for (const id of all) { this.leaveBoarding(id); if (this.unloadAt.has(id)) this.unloadAt.delete(id); }
        this.takeOff(all);
        for (const ids of this.domains(all)) {
          if (!ids.length) continue;
          const slots = this.formationSlots(ids, cmd.x, cmd.y, cmd.formation, cmd.queue ? 'queued' : 'move');
          const pace = this.marchPace(ids, cmd.formation);
          const ready: number[] = [];
          const goals: Waypoint[] = [];
          ids.forEach((id, i) => {
            this.clearTask(id);
            e.order[id] = Order.Move;
            e.attackTarget[id] = -1;
            if (cmd.queue && e.moving[id]) {
              const q = this.orders.get(id) ?? [];
              q.push({ ...slots[i], pace });
              this.orders.set(id, q);
              return;
            }
            this.orders.delete(id);
            this.setPace(id, pace);
            ready.push(id);
            goals.push(slots[i]);
          });
          if (ready.length) this.startMove(ready, goals, !!pace);
        }
        break;
      }
      case 'stop':
        for (const id of cmd.ids.filter(owned)) {
          const ad = ENTITY_DEFS[e.kind[id]];
          if (ad.air && !ad.heli && !e.landed[id]) {
            // Stop sends planes home to land.
            const base = this.nearestAirbase(id);
            if (base >= 0) {
              e.returning[id] = 1;
              e.attackTarget[id] = -1;
              e.order[id] = Order.Move;
              this.startMove([id], [{ x: e.x[base], y: e.y[base] }]);
              continue;
            }
          }
          this.clearTask(id);
          this.halt(id);
          e.order[id] = Order.None;
          e.attackTarget[id] = -1;
          e.guardX[id] = e.x[id];
          e.guardY[id] = e.y[id];
        }
        break;
      case 'attack': {
        let t = cmd.target;
        if (!(t >= 0 && t < e.count && e.alive[t] && this.isEnemy(c.player, e.owner[t]))) return;
        if (this.peaceTicksLeft()) return;
        // Planes parked on their airfield cannot be hit themselves: the strike goes in on the airbase (which takes them with it).
        if (e.landed[t]) {
          const base = this.parkedAt(t);
          if (base < 0) return;
          t = base;
        }
        const mine = [...new Set(cmd.ids.filter(owned))].filter((id) => ENTITY_DEFS[e.kind[id]].attack).sort((a, b) => a - b);
        const ids = mine.filter((id) => this.canHit(id, t));
        // Those that cannot hit it (bombers against aircraft, say) go along and fight what they can on the way.
        const along = mine.filter((id) => !ids.includes(id));
        if (along.length) this.apply({ ...c, cmd: { type: 'attackMove', ids: along, x: e.x[t], y: e.y[t] } });
        this.takeOff(ids);
        for (const id of ids) {
          this.leaveBoarding(id);
          this.clearTask(id);
          this.orders.delete(id);
          e.order[id] = Order.Attack;
          e.attackTarget[id] = t;
          e.chaseTimer[id] = 0;
        }
        break;
      }
      case 'attackMove': {
        const all = [...new Set(cmd.ids.filter(owned))].sort((a, b) => a - b);
        for (const id of all) this.leaveBoarding(id);
        this.takeOff(all);
        for (const ids of this.domains(all)) {
          if (!ids.length) continue;
          const slots = this.formationSlots(ids, cmd.x, cmd.y, cmd.formation);
          const pace = this.marchPace(ids, cmd.formation);
          ids.forEach((id, i) => {
            this.setPace(id, pace);
            this.clearTask(id);
            this.orders.delete(id);
            e.attackTarget[id] = -1;
            // Units that cannot fight just walk there.
            e.order[id] = ENTITY_DEFS[e.kind[id]].attack ? Order.AttackMove : Order.Move;
            e.amX[id] = slots[i].x;
            e.amY[id] = slots[i].y;
          });
          this.startMove(ids, slots, !!pace);
        }
        break;
      }
      case 'board': {
        const t = cmd.transport;
        if (!(t >= 0 && t < e.count && e.alive[t] && e.owner[t] === c.player && ENTITY_DEFS[e.kind[t]].capacity)) return;
        const ids = [...new Set(cmd.ids.filter(owned))].filter((id) => !ENTITY_DEFS[e.kind[id]].naval && !ENTITY_DEFS[e.kind[id]].air && !e.hidden[id]).sort((a, b) => a - b);
        for (const id of ids) {
          this.clearTask(id);
          this.orders.delete(id);
          e.order[id] = Order.Move;
          e.attackTarget[id] = -1;
          e.carrier[id] = t;
          e.chaseTimer[id] = 0;
        }
        // The boat comes to the troops: sail to the beach nearest their center if it is not there already.
        if (ids.length && !this.unloadAt.has(t)) {
          let cx = 0, cy = 0;
          for (const id of ids) { cx += e.x[id]; cy += e.y[id]; }
          cx = Math.trunc(cx / ids.length); cy = Math.trunc(cy / ids.length);
          const region = this.grid.region(Math.floor(cx / FP), Math.floor(cy / FP));
          const f = this.grid.nearestFree(Math.floor(e.x[t] / FP), Math.floor(e.y[t] / FP), 2);
          if (!f || this.grid.region(f[0], f[1]) !== region) {
            const spot = this.landingSpot(cx, cy, this.waterGrid.region(Math.floor(e.x[t] / FP), Math.floor(e.y[t] / FP)), 24);
            if (spot) { this.orders.delete(t); this.startMove([t], [spot]); }
          }
        }
        break;
      }
      case 'unload': {
        const t = cmd.transport;
        if (!(t >= 0 && t < e.count && e.alive[t] && e.owner[t] === c.player && ENTITY_DEFS[e.kind[t]].capacity)) return;
        const spot = this.landingSpot(cmd.x, cmd.y, this.waterGrid.region(Math.floor(e.x[t] / FP), Math.floor(e.y[t] / FP)), 24);
        if (!spot) return;
        this.orders.delete(t);
        this.unloadTries.set(t, 0);
        this.unloadAt.set(t, { x: cmd.x, y: cmd.y });
        this.startMove([t], [spot]);
        break;
      }
      case 'build': {
        const def = ENTITY_DEFS[cmd.kind];
        if (!def || !def.building || !def.placement) return;
        if ((def.minAge ?? 0) > this.players[c.player].age || (def.lastAge ?? 99) < this.players[c.player].age) return;
        const ids = [...new Set(cmd.ids.filter(owned))].filter((id) => ENTITY_DEFS[e.kind[id]].builder).sort((a, b) => a - b);
        if (!ids.length && !def.selfBuild) return;
        const [x, y] = snapBuilding(cmd.kind, cmd.x, cmd.y);
        if (!checkPlacement(this.placement, c.player, cmd.kind, x, y).ok) return;
        if (cmd.kind === EntityKind.City && this.cityCount(c.player) >= this.players[c.player].cityLimit) return;
        if (def.wonder && this.wonderTaken(cmd.kind)) return;
        if (!this.pay(c.player, this.itemCost(c.player, cmd.kind))) return;
        const b = this.spawnAt(cmd.kind, c.player, x, y, false);
        this.players[c.player].stats.buildingsBuilt++;
        for (const id of ids) { this.orders.delete(id); this.assignTask(id, b); }
        break;
      }
      case 'work': {
        const t = cmd.target;
        if (!(t >= 0 && t < e.count && e.alive[t] && e.owner[t] === c.player && ENTITY_DEFS[e.kind[t]].building)) return;
        const ids = [...new Set(cmd.ids.filter(owned))].filter((id) => ENTITY_DEFS[e.kind[id]].builder).sort((a, b) => a - b);
        for (const id of ids) { this.orders.delete(id); this.assignTask(id, t); }
        break;
      }
      case 'hunt': {
        const ids = [...new Set(cmd.ids.filter(owned))].filter((id) => ENTITY_DEFS[e.kind[id]].builder).sort((a, b) => a - b);
        for (const id of ids) { this.orders.delete(id); this.assignHunt(id, cmd.animal); }
        break;
      }
      case 'train': {
        const b = cmd.building;
        if (!(b >= 0 && b < e.count && e.alive[b] && e.owner[b] === c.player && e.built[b])) return;
        if (this.assimilating.has(b)) return;
        const def = ENTITY_DEFS[e.kind[b]];
        const pl = this.players[c.player];
        const q = this.trainQueues.get(b) ?? [];
        if (isTech(cmd.kind)) {
          if (!this.canResearch(c.player, e.kind[b], cmd.kind) || q.length >= 15) return;
          if (!this.pay(c.player, this.itemCost(c.player, cmd.kind))) return;
          q.push(cmd.kind);
          this.trainQueues.set(b, q);
          break;
        }
        if (!def.trains?.includes(cmd.kind)) return;
        // Train the line's current tier.
        const line = lineAt(cmd.kind, pl.age);
        const kind = line ? pl.tiers[line] : cmd.kind;
        if ((ENTITY_DEFS[kind].minAge ?? 0) > pl.age) return;
        if (isMissile(kind) && missileBlock(kind, pl.levels.military, this.tick, this.setup.nukesAfter)) return;
        const n = Math.max(1, Math.min(10, cmd.count | 0));
        for (let k = 0; k < n && q.length < 15; k++) {
          if (!this.pay(c.player, this.itemCost(c.player, kind))) break;
          q.push(kind);
        }
        if (q.length) this.trainQueues.set(b, q);
        break;
      }
      case 'cancelTrain': {
        const b = cmd.building;
        const q = this.trainQueues.get(b);
        if (!q || !q.length || e.owner[b] !== c.player) return;
        const idx = cmd.index >= 0 && cmd.index < q.length ? cmd.index : q.length - 1;
        const [k] = q.splice(idx, 1);
        this.refund(c.player, this.itemCost(c.player, k, true));
        if (idx === 0) e.trainProgress[b] = 0;
        if (!q.length) this.trainQueues.delete(b);
        break;
      }
      case 'launch': {
        const b = cmd.silo;
        if (!(b >= 0 && b < e.count && e.alive[b] && e.owner[b] === c.player && e.kind[b] === EntityKind.MissileSilo && e.built[b])) return;
        this.launch(b, cmd.x, cmd.y, cmd.missile ?? 'nuke');
        break;
      }
      case 'pact':
      case 'gift': {
        const a = this.players[c.player], b = this.players[cmd.target];
        if (!Number.isInteger(cmd.target) || !b || a === b || a.defeated || b.defeated) return;
        if (cmd.type === 'pact') {
          if (cmd.offer === true) a.offers |= 1 << b.id;
          else if (cmd.offer === false) a.offers &= ~(1 << b.id);
          return;
        }
        const r = cmd.resource;
        if (a.setup.team !== b.setup.team || !TRADE_RESOURCES.includes(r) || a.res[r] < TRADE_LOT) return;
        if (this.embargoed(a.id) || this.embargoed(b.id) || (r === 'oil' && Math.min(a.age, b.age) < 5)) return;
        a.res[r] -= TRADE_LOT;
        b.res[r] += TRADE_LOT;
        return;
      }
      case 'trade': {
        const r = TRADE_RESOURCES.indexOf(cmd.resource);
        const lots = Math.max(1, Math.min(10, cmd.lots | 0));
        if (r < 0 || this.embargoed(c.player)) return;
        if (cmd.resource === 'oil' && this.players[c.player].age < 5) return;
        let market = false;
        for (let i = 0; i < e.count && !market; i++) market = e.alive[i] === 1 && e.built[i] === 1 && e.owner[i] === c.player && e.kind[i] === EntityKind.Market;
        if (!market) return;
        const res = this.players[c.player].res as unknown as Record<string, number>;
        let done = 0, wealth = 0;
        for (let k = 0; k < lots; k++) {
          const price = this.prices[r];
          if (cmd.buy) {
            if (res.wealth < price) break;
            res.wealth -= price; res[cmd.resource] += TRADE_LOT; wealth += price;
            this.prices[r] = Math.min(PRICE_MAX, price + PRICE_STEP);
          } else {
            if (res[cmd.resource] < TRADE_LOT) break;
            const pay = sellPrice(price);
            res[cmd.resource] -= TRADE_LOT; res.wealth += pay; wealth += pay;
            this.prices[r] = Math.max(PRICE_MIN, price - PRICE_STEP);
          }
          done++;
        }
        if (done) this.events.push({ t: 'trade', owner: c.player, resource: cmd.resource, buy: cmd.buy, lots: done, wealth });
        break;
      }
      case 'surrender': {
        const e2 = this.ents;
        for (let i = 0; i < e2.count; i++) if (e2.alive[i] && e2.owner[i] === c.player && e2.kind[i] === EntityKind.City) this.kill(i, -1);
        break;
      }
      case 'rally': {
        const b = cmd.building;
        if (!(b >= 0 && b < e.count && e.alive[b] && e.owner[b] === c.player && ENTITY_DEFS[e.kind[b]].building)) return;
        e.rallyX[b] = cmd.x;
        e.rallyY[b] = cmd.y;
        e.hasRally[b] = 1;
        break;
      }
    }
  }

  /**
   * Formation: a grid roughly square, centered on the target, facing the
   * direction of travel. Slots are matched to units by sorted position so
   * paths cross as little as possible.
   */
  /** The nearest free tile (the given one first) at least `gap` (fixed-point) from every point in `taken`, within r tiles. */
  private freeTileNear(grid: PassGrid, tx: number, ty: number, taken: [number, number][], gap: number, r: number): [number, number] | null {
    for (let d = 0; d <= r; d++) for (let dy = -d; dy <= d; dy++) for (let dx = -d; dx <= d; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== d) continue;
      const x = tx + dx, y = ty + dy;
      if (grid.blocked(x, y)) continue;
      const cx = x * FP + FP / 2, cy = y * FP + FP / 2;
      if (taken.some(([px, py]) => (px - cx) * (px - cx) + (py - cy) * (py - cy) < gap * gap)) continue;
      return [x, y];
    }
    return null;
  }

  /**
   * Formation pace: units marching in formation move at the slowest member's speed, so
   * the army arrives together. Each gets its own speed back when it stops or starts to fight.
   */
  private readonly pace = new Map<number, number>();
  private marchPace(ids: number[], formation?: Formation): number {
    const e = this.ents;
    const def = ENTITY_DEFS[e.kind[ids[0]]];
    if (!formation || ids.length < 2 || def.air || def.naval) return 0;
    let slowest = Infinity;
    for (const id of ids) slowest = Math.min(slowest, this.pace.get(id) ?? e.speed[id]);
    return slowest;
  }

  private setPace(id: number, speed: number) {
    this.restorePace(id);
    if (!speed) return;
    this.pace.set(id, this.ents.speed[id]);
    this.ents.speed[id] = Math.min(speed, this.ents.speed[id]);
  }

  private restorePace(id: number) {
    const base = this.pace.get(id);
    if (base === undefined) return;
    if (this.ents.alive[id]) this.ents.speed[id] = base;
    this.pace.delete(id);
  }
  private paceSystem() {
    const e = this.ents;
    for (const id of this.pace.keys()) {
      if (!e.alive[id] || !e.moving[id] || e.attackTarget[id] >= 0) this.restorePace(id);
    }
  }

  /**
   * Slots for a group order. With a formation, land armies take a shape facing the march:
   * line (melee front, ranged behind, siege at the back, cavalry on the wings), box (melee
   * outside, the rest inside) or column (narrow, for passes and fords).
   */
  private formationSlots(ids: number[], x: number, y: number, formation?: Formation, intent: 'move' | 'queued' | 'converge' = 'converge'): Waypoint[] {
    const e = this.ents;
    const n = ids.length;
    const d0 = ENTITY_DEFS[e.kind[ids[0]]];
    if (formation && n >= 2 && !d0.air && !d0.naval) {
      const slots = this.shapedSlots(ids, x, y, formation, intent === 'queued');
      this.clearBlockedSlots(slots);
      return slots;
    }
    const cols = Math.max(1, Math.ceil(isqrt(n * 100) / 10));
    const grid = this.gridOf(ids[0]);
    // Big units are kept apart by their collision radius (separation), not by wider formations:
    // wider formations spread assault waves too thin for the AI to finish a city.
    const naval = !!ENTITY_DEFS[e.kind[ids[0]]].naval;
    let spacing = Math.round(FP * (naval ? 1.6 : ENTITY_DEFS[e.kind[ids[0]]].air ? 1.2 : 0.9));
    if (naval) {
      // Ships hold slots a hull apart: otherwise separation pushes them off their slots and
      // they jiggle back and forth trying to reach them.
      let widest = 0;
      for (const id of ids) widest = Math.max(widest, e.radius[id]);
      spacing = Math.max(spacing, widest * 2 + Math.round(FP * 0.3));
    }
    // Loose attack-moves converge on a target, often a city. Reserving an outer
    // ring here spreads the wave beyond capture range before combat starts.
    const reserve = !naval && !d0.air && intent !== 'converge';
    const usedPts: [number, number][] = [];
    const slots: Waypoint[] = [];
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const rowsTotal = Math.ceil(n / cols);
      let sx = x + (col * 2 - (cols - 1)) * (spacing >> 1);
      let sy = y + (row * 2 - (rowsTotal - 1)) * (spacing >> 1);
      if (!reserve && !d0.air && grid.blockedFp(sx, sy)) {
        const f = grid.nearestFree(Math.floor(sx / FP), Math.floor(sy / FP));
        if (f) {
          let [fx, fy] = f;
          if (naval) {
            const alt = this.freeTileNear(grid, fx, fy, usedPts, spacing, 8);
            if (alt) [fx, fy] = alt;
          }
          sx = fx * FP + FP / 2; sy = fy * FP + FP / 2;
        }
      }
      if (naval) usedPts.push([sx, sy]);
      slots.push({ x: sx, y: sy });
    }
    if (reserve) this.clearBlockedSlots(slots);
    // Match: sort units by (y, x) and slots by (y, x).
    const order = ids.map((_, i) => i).sort((a, b) => e.y[ids[a]] - e.y[ids[b]] || e.x[ids[a]] - e.x[ids[b]] || a - b);
    const sortedSlots = slots.map((_, i) => i).sort((a, b) => slots[a].y - slots[b].y || slots[a].x - slots[b].x || a - b);
    const out: Waypoint[] = new Array(n);
    order.forEach((ui, k) => (out[ui] = slots[sortedSlots[k]]));
    return out;
  }

  /** Reserve the intact ranks first so displaced units cannot claim someone else's destination. */
  private clearBlockedSlots(slots: Waypoint[]) {
    const grid = this.grid;
    if (!slots.some(s => grid.blockedFp(s.x, s.y))) return;
    const reserved = new Set<number>();
    for (const s of slots) {
      if (!grid.blockedFp(s.x, s.y)) reserved.add(Math.floor(s.y / FP) * grid.size + Math.floor(s.x / FP));
    }
    for (const s of slots) {
      if (!grid.blockedFp(s.x, s.y)) continue;
      const tile = grid.nearestFree(Math.floor(s.x / FP), Math.floor(s.y / FP), 24, reserved);
      if (!tile) continue;
      reserved.add(tile[1] * grid.size + tile[0]);
      s.x = tile[0] * FP + FP / 2;
      s.y = tile[1] * FP + FP / 2;
    }
  }

  private startMove(ids: number[], slots: Waypoint[], formed = false): void {
    const e = this.ents;
    let flow: FlowField | null = null;
    const flying = ENTITY_DEFS[e.kind[ids[0]]].air;
    // Keep clear formation lanes straight. A shared field draws everyone to the
    // same tile and wastes a full-map search on small adjustments in open ground.
    const direct = formed && ids.length >= FLOW_GROUP_MIN && ids.every((id, i) => {
      const { x, y } = slots[i];
      return !this.grid.blockedFp(x, y) &&
        this.grid.region(Math.floor(e.x[id] / FP), Math.floor(e.y[id] / FP)) === this.grid.region(Math.floor(x / FP), Math.floor(y / FP)) &&
        this.grid.lineFree(e.x[id], e.y[id], x, y);
    });
    if (ids.length >= FLOW_GROUP_MIN && !flying && !direct) {
      // Group center target tile; shared field.
      let cx = 0, cy = 0;
      for (const s of slots) { cx += s.x; cy += s.y; }
      cx = Math.trunc(cx / slots.length);
      cy = Math.trunc(cy / slots.length);
      let gt: [number, number] | null = [Math.floor(cx / FP), Math.floor(cy / FP)];
      const grid = this.gridOf(ids[0]);
      gt = grid.nearestFree(gt[0], gt[1]);
      if (gt) flow = new FlowField(grid, gt[0], gt[1]);
    }
    ids.forEach((id, i) => {
      this.releaseFlow(id);
      e.tx[id] = slots[i].x;
      e.ty[id] = slots[i].y;
      e.moving[id] = 1;
      e.stuck[id] = 0;
      e.repaths[id] = 0;
      e.bestDist[id] = 0x7fffffff;
      e.pathIdx[id] = 0;
      if (flying || direct) {
        this.paths.set(id, [slots[i].x, slots[i].y]);
      } else if (flow) {
        flow.refs++;
        this.flows.set(id, flow);
        this.paths.delete(id);
      } else {
        this.paths.set(id, this.pfOf(id).find(e.x[id], e.y[id], slots[i].x, slots[i].y));
      }
    });
  }

  private releaseFlow(id: number) {
    const f = this.flows.get(id);
    if (f) { f.refs--; this.flows.delete(id); }
  }

  private halt(id: number) {
    const e = this.ents;
    e.moving[id] = 0;
    e.tx[id] = e.x[id];
    e.ty[id] = e.y[id];
    this.paths.delete(id);
    this.releaseFlow(id);
    this.orders.delete(id);
  }

  private arrive(id: number) {
    const e = this.ents;
    e.moving[id] = 0;
    this.paths.delete(id);
    this.releaseFlow(id);
    const q = this.orders.get(id);
    if (q && q.length) {
      const next = q.shift()!;
      if (!q.length) this.orders.delete(id);
      this.setPace(id, next.pace);
      this.startMove([id], [next]);
      return;
    }
    if (e.order[id] === Order.Move || e.order[id] === Order.AttackMove) {
      if (e.attackTarget[id] < 0) {
        e.order[id] = Order.None;
        e.guardX[id] = e.x[id];
        e.guardY[id] = e.y[id];
      }
    }
  }

  /** Current steering target for a moving unit, or null if it should arrive. */
  private steerTarget(id: number): [number, number] | null {
    const e = this.ents;
    const x = e.x[id], y = e.y[id];
    const gx = e.tx[id], gy = e.ty[id];
    const flow = this.flows.get(id);
    if (flow) {
      const dx = gx - x, dy = gy - y;
      const near = dx * dx + dy * dy < (6 * FP) * (6 * FP);
      if (near && this.gridOf(id).lineFree(x, y, gx, gy)) {
        this.releaseFlow(id);
        this.paths.set(id, [gx, gy]);
        e.pathIdx[id] = 0;
        return [gx, gy];
      }
      const n = flow.next(Math.floor(x / FP), Math.floor(y / FP));
      if (n) return n;
      // At the field's goal tile (or cut off): finish with A*.
      this.releaseFlow(id);
      this.paths.set(id, this.pfOf(id).find(x, y, gx, gy));
      e.pathIdx[id] = 0;
    }
    const path = this.paths.get(id);
    if (!path) return null;
    const sp = e.speed[id];
    while (e.pathIdx[id] * 2 < path.length) {
      const wx = path[e.pathIdx[id] * 2];
      const wy = path[e.pathIdx[id] * 2 + 1];
      const last = (e.pathIdx[id] + 1) * 2 >= path.length;
      const dx = wx - x, dy = wy - y;
      const reach = last ? sp : sp + (FP >> 2);
      if (dx * dx + dy * dy > reach * reach) return [wx, wy];
      e.pathIdx[id]++;
    }
    return null;
  }

  private moveSystem(): void {
    const e = this.ents;
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || !e.moving[id] || e.hidden[id]) continue;
      const grid = this.gridOf(id);
      const t = this.steerTarget(id);
      if (!t) {
        // Snap onto the final slot if it is free and close.
        const dx = e.tx[id] - e.x[id], dy = e.ty[id] - e.y[id];
        if (dx * dx + dy * dy <= e.speed[id] * e.speed[id] &&
            (ENTITY_DEFS[e.kind[id]].air || !grid.blockedFp(e.tx[id], e.ty[id]))) {
          e.x[id] = e.tx[id]; e.y[id] = e.ty[id];
        }
        this.arrive(id);
        continue;
      }
      const dx = t[0] - e.x[id];
      const dy = t[1] - e.y[id];
      const dist = isqrt(dx * dx + dy * dy);
      const sp = e.speed[id];
      let nx: number, ny: number;
      if (dist <= sp) { nx = t[0]; ny = t[1]; }
      else { nx = e.x[id] + Math.trunc((dx * sp) / dist); ny = e.y[id] + Math.trunc((dy * sp) / dist); }
      const max = this.map.size * FP - 1;
      if (ENTITY_DEFS[e.kind[id]].air) { e.x[id] = Math.max(0, Math.min(max, nx)); e.y[id] = Math.max(0, Math.min(max, ny)); }
      else if (!grid.blockedFp(nx, ny)) { e.x[id] = nx; e.y[id] = ny; }
      else if (!grid.blockedFp(nx, e.y[id])) e.x[id] = nx;
      else if (!grid.blockedFp(e.x[id], ny)) e.y[id] = ny;

      // Progress tracking toward the current waypoint (detours are fine).
      if (t[0] !== e.wpx[id] || t[1] !== e.wpy[id]) {
        e.wpx[id] = t[0]; e.wpy[id] = t[1];
        e.bestDist[id] = 0x7fffffff;
      }
      const wx = t[0] - e.x[id], wy = t[1] - e.y[id];
      const wd = isqrt(wx * wx + wy * wy);
      const fx = e.tx[id] - e.x[id], fy = e.ty[id] - e.y[id];
      const fd = isqrt(fx * fx + fy * fy);
      if (wd + (FP >> 4) < e.bestDist[id]) { e.bestDist[id] = wd; e.stuck[id] = 0; }
      else if (++e.stuck[id] > 15) {
        // Crowded at the destination: good enough. Far away: try a fresh path once or twice.
        if (fd < 2 * FP || e.repaths[id] >= 2) this.arrive(id);
        else {
          e.repaths[id]++;
          e.stuck[id] = 0;
          this.releaseFlow(id);
          this.paths.set(id, this.pfOf(id).find(e.x[id], e.y[id], e.tx[id], e.ty[id]));
          e.pathIdx[id] = 0;
        }
      }
    }
  }

  /** Push overlapping units apart. Moving units shove idle ones; equals split the push. */
  private separationSystem(): void {
    const e = this.ents;
    const S = this.map.size;
    const head = this.cellHead;
    this.buildHash();
    // Look far enough to catch every overlapping pair: two large bodies (ships) can overlap
    // from two cells apart.
    let maxR = 0;
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.radius[i] > maxR) maxR = e.radius[i];
    const reach = maxR * 2 > FP ? 2 : 1;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.radius[i] === 0) continue;
      const cx = Math.floor(e.x[i] / FP);
      const cy = Math.floor(e.y[i] / FP);
      for (let oy = -reach; oy <= reach; oy++) {
        for (let ox = -reach; ox <= reach; ox++) {
          const gx = cx + ox, gy = cy + oy;
          if (gx < 0 || gy < 0 || gx >= S || gy >= S) continue;
          for (let j = head[gy * S + gx]; j !== -1; j = this.cellNext[j]) {
            if (j <= i || !ENTITY_DEFS[e.kind[i]].naval !== !ENTITY_DEFS[e.kind[j]].naval || ENTITY_DEFS[e.kind[i]].air || ENTITY_DEFS[e.kind[j]].air) continue;
            let dx = e.x[j] - e.x[i];
            let dy = e.y[j] - e.y[i];
            const minD = e.radius[i] + e.radius[j];
            const d2 = dx * dx + dy * dy;
            if (d2 >= minD * minD) continue;
            let d = isqrt(d2);
            if (d === 0) { dx = ((i * 7 + j * 13) % 5) - 2 || 1; dy = ((i * 11 + j * 3) % 5) - 2; d = isqrt(dx * dx + dy * dy); }
            const overlap = minD - d;
            const mi = e.moving[i], mj = e.moving[j];
            // share of the push taken by i (out of 4)
            const si = mi === mj ? 2 : mi ? 1 : 3;
            const pxI = Math.trunc((dx * overlap * si) / (d * 4));
            const pyI = Math.trunc((dy * overlap * si) / (d * 4));
            const pxJ = Math.trunc((dx * overlap * (4 - si)) / (d * 4));
            const pyJ = Math.trunc((dy * overlap * (4 - si)) / (d * 4));
            const okI = !this.gridOf(i).blockedFp(e.x[i] - pxI, e.y[i] - pyI);
            const okJ = !this.gridOf(j).blockedFp(e.x[j] + pxJ, e.y[j] + pyJ);
            if (okI && okJ) {
              e.x[i] -= pxI; e.y[i] -= pyI;
              e.x[j] += pxJ; e.y[j] += pyJ;
            } else if (okI || okJ) {
              // One side is against a wall (a shore, a building): the other gives way fully.
              const fx = Math.trunc((dx * overlap) / d), fy = Math.trunc((dy * overlap) / d);
              if (okI && !this.gridOf(i).blockedFp(e.x[i] - fx, e.y[i] - fy)) { e.x[i] -= fx; e.y[i] -= fy; }
              else if (okJ && !this.gridOf(j).blockedFp(e.x[j] + fx, e.y[j] + fy)) { e.x[j] += fx; e.y[j] += fy; }
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ tasks

  private clearTask(id: number) {
    const e = this.ents;
    e.task[id] = Task.None;
    e.target[id] = -1;
    e.slot[id] = -1;
    e.working[id] = 0;
  }

  /** Free work slot at a gather building, or -1. */
  freeSlot(b: number, except = -1): number {
    const e = this.ents;
    const slots = ENTITY_DEFS[e.kind[b]].gather!.slots;
    const used = new Uint8Array(slots);
    for (let i = 0; i < e.count; i++) {
      if (i === except || !e.alive[i] || e.task[i] !== Task.Gather || e.target[i] !== b) continue;
      if (e.slot[i] >= 0 && e.slot[i] < slots) used[e.slot[i]] = 1;
    }
    for (let s = 0; s < slots; s++) if (!used[s]) return s;
    return -1;
  }

  /** Send a citizen to build or work at building `b`. Overflow goes to the nearest same-kind building with room. */
  assignTask(id: number, b: number) {
    const e = this.ents;
    e.taskRetries[id] = 0;
    e.working[id] = 0;
    if (!e.built[b] || e.hp[b] < this.maxHp(b)) {
      // Construct, or repair a damaged building.
      e.task[id] = Task.Build;
      e.target[id] = b;
      e.slot[id] = -1;
      this.goToTask(id);
      return;
    }
    const g = ENTITY_DEFS[e.kind[b]].gather;
    if (!g) { this.clearTask(id); return; }
    let target = b;
    let slot = this.freeSlot(b, id);
    if (slot < 0) {
      let best = -1, bestD = 20 * 20 * FP * FP;
      for (let i = 0; i < e.count; i++) {
        if (i === b || !e.alive[i] || !e.built[i] || e.kind[i] !== e.kind[b] || e.owner[i] !== e.owner[id]) continue;
        const dx = e.x[i] - e.x[b], dy = e.y[i] - e.y[b];
        const d = dx * dx + dy * dy;
        if (d < bestD && this.freeSlot(i, id) >= 0) { bestD = d; best = i; }
      }
      if (best < 0) { this.clearTask(id); return; }
      target = best;
      slot = this.freeSlot(best, id);
    }
    e.task[id] = Task.Gather;
    e.target[id] = target;
    e.slot[id] = slot;
    this.goToTask(id);
  }

  footRectFp(b: number): [number, number, number, number] {
    const e = this.ents;
    const [x0, y0, x1, y1] = footprintRect(e.kind[b], e.x[b], e.y[b]);
    return [x0 * FP, y0 * FP, (x1 + 1) * FP, (y1 + 1) * FP];
  }

  private distToRect(id: number, b: number): number {
    const e = this.ents;
    const [x0, y0, x1, y1] = this.footRectFp(b);
    const dx = Math.max(x0 - e.x[id], 0, e.x[id] - x1);
    const dy = Math.max(y0 - e.y[id], 0, e.y[id] - y1);
    return isqrt(dx * dx + dy * dy);
  }

  /** Where a worker should stand for its task. */
  private taskPoint(id: number): Waypoint {
    const e = this.ents;
    const b = e.target[id];
    const kind = e.kind[b];
    const s = e.slot[id];
    if (e.task[id] === Task.Gather && kind === EntityKind.Farm) {
      const offs = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
      const o = offs[s % 4];
      return { x: e.x[b] + o[0] * Math.round(FP * 0.7), y: e.y[b] + o[1] * Math.round(FP * 0.7) };
    }
    if (e.task[id] === Task.Gather && kind === EntityKind.WoodCamp) {
      const spots = this.campSpots.get(b);
      if (spots && spots.length) {
        const k = (s % (spots.length / 2)) * 2;
        return { x: spots[k], y: spots[k + 1] };
      }
    }
    const [x0, y0, x1, y1] = this.footRectFp(b);
    const pad = Math.round(FP * 0.45) + e.radius[id];
    if (e.task[id] === Task.Gather) {
      // Spread gatherers around the footprint, starting at the front (south) side.
      const w = x1 - x0, h = y1 - y0;
      const per = 2 * (w + h) + 8 * pad;
      const slots = ENTITY_DEFS[kind].gather!.slots;
      let t = Math.trunc((per * s) / slots) + (w >> 1);
      const ex0 = x0 - pad, ey0 = y0 - pad, ew = w + 2 * pad, eh = h + 2 * pad;
      // walk the expanded rectangle clockwise from bottom-left
      t %= 2 * (ew + eh);
      if (t < ew) return { x: ex0 + t, y: ey0 + eh };
      t -= ew;
      if (t < eh) return { x: ex0 + ew, y: ey0 + eh - t };
      t -= eh;
      if (t < ew) return { x: ex0 + ew - t, y: ey0 };
      t -= ew;
      return { x: ex0, y: ey0 + t };
    }
    // Builders: closest point on the padded footprint.
    const px = Math.min(Math.max(e.x[id], x0 - pad), x1 + pad);
    const py = Math.min(Math.max(e.y[id], y0 - pad), y1 + pad);
    if (px > x0 - pad && px < x1 + pad && py > y0 - pad && py < y1 + pad) return { x: e.x[b], y: y1 + pad };
    return { x: px, y: py };
  }

  private goToTask(id: number) {
    const pt = this.taskPoint(id);
    this.startMove([id], [pt]);
  }

  private taskSystem(): void {
    const e = this.ents;
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.task[id] === Task.None) continue;
      if (e.task[id] === Task.Hunt) { this.huntTask(id); continue; }
      const b = e.target[id];
      if (b < 0 || !e.alive[b] || e.owner[b] !== e.owner[id]) { this.clearTask(id); continue; }
      if (e.task[id] === Task.Build && e.built[b] && e.hp[b] >= this.maxHp(b)) {
        // Construction or repair finished.
        const g = ENTITY_DEFS[e.kind[b]].gather;
        if (g) this.assignTask(id, b);
        else this.clearTask(id);
        continue;
      }
      if (e.moving[id]) { e.working[id] = 0; continue; }
      const reach = e.task[id] === Task.Build ? FP + (FP >> 1) : FP * 2;
      const farm = e.kind[b] === EntityKind.Farm && e.task[id] === Task.Gather;
      const atSite = farm ? this.distToRect(id, b) === 0 || this.distToRect(id, b) < FP >> 1 : this.distToRect(id, b) <= reach;
      const camp = e.kind[b] === EntityKind.WoodCamp && e.task[id] === Task.Gather;
      let ok = atSite;
      if (camp) {
        const p = this.taskPoint(id);
        const dx = p.x - e.x[id], dy = p.y - e.y[id];
        ok = dx * dx + dy * dy <= (FP * 3 / 2) * (FP * 3 / 2) || atSite;
      }
      if (ok) { e.working[id] = 1; e.taskRetries[id] = 0; continue; }
      e.working[id] = 0;
      if (e.taskRetries[id] < 4) { e.taskRetries[id]++; this.goToTask(id); }
      else this.clearTask(id);
    }
  }

  /** Hunters on animal `a`, not counting `except`. */
  private huntersOn(a: number, except = -1): number[] {
    const e = this.ents;
    const out: number[] = [];
    for (let i = 0; i < e.count; i++) if (i !== except && e.alive[i] && e.task[i] === Task.Hunt && e.target[i] === a) out.push(i);
    return out;
  }

  /** Send a citizen to hunt animal `a` (or the nearest one in its herd with room). */
  assignHunt(id: number, a: number): boolean {
    const e = this.ents;
    const w = this.wild.animals;
    if (!(a >= 0 && a < w.length && w[a].alive)) return false;
    let target = a;
    if (this.huntersOn(a, id).length >= HUNTERS_PER_ANIMAL) {
      target = -1;
      let bd = 6 * FP * 6 * FP;
      w.forEach((o, i) => {
        if (!o.alive || i === a) return;
        const dx = o.x - w[a].x, dy = o.y - w[a].y, d = dx * dx + dy * dy;
        if (d < bd && this.huntersOn(i, id).length < HUNTERS_PER_ANIMAL) { bd = d; target = i; }
      });
      if (target < 0) return false;
    }
    const used = new Set(this.huntersOn(target, id).map((i) => e.slot[i]));
    let slot = 0;
    while (used.has(slot)) slot++;
    e.task[id] = Task.Hunt;
    e.target[id] = target;
    e.slot[id] = slot;
    e.working[id] = 0;
    e.taskRetries[id] = 0;
    this.goHunt(id);
    return true;
  }

  private huntPoint(id: number): Waypoint {
    const a = this.wild.animals[this.ents.target[id]];
    const offs = [[0, 1], [-1, -1], [1, -1]];
    const o = offs[this.ents.slot[id] % 3];
    const p = { x: a.x + o[0] * Math.round(FP * 0.55), y: a.y + o[1] * Math.round(FP * 0.55) };
    return this.grid.blockedFp(p.x, p.y) ? { x: a.x, y: a.y } : p;
  }

  private goHunt(id: number) {
    this.startMove([id], [this.huntPoint(id)]);
  }

  private huntTask(id: number) {
    const e = this.ents;
    const a = this.wild.animals[e.target[id]];
    if (!a || !a.alive) {
      // Animal used up: move on to the next one in the herd, if any.
      e.working[id] = 0;
      const next = this.wild.nearest(e.x[id], e.y[id], 8 * FP);
      if (next < 0 || !this.assignHunt(id, next)) this.clearTask(id);
      return;
    }
    const p = this.huntPoint(id);
    const dx = p.x - e.x[id], dy = p.y - e.y[id];
    const near = dx * dx + dy * dy <= (FP * 3 / 4) * (FP * 3 / 4);
    if (near) { e.working[id] = 1; e.taskRetries[id] = 0; return; }
    e.working[id] = 0;
    if (e.moving[id]) {
      // The animal wandered off: follow it.
      const ddx = p.x - e.tx[id], ddy = p.y - e.ty[id];
      if (ddx * ddx + ddy * ddy > FP * FP) this.goHunt(id);
      return;
    }
    if (e.taskRetries[id] < 6) { e.taskRetries[id]++; this.goHunt(id); }
    else this.clearTask(id);
  }

  /** Working hunters wear their animal down; when it falls its owner gets all its food at once. */
  private huntingSystem(): void {
    const e = this.ents;
    const w = this.wild.animals;
    for (const a of w) a.hunters = 0;
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.task[id] !== Task.Hunt || !e.working[id]) continue;
      const a = w[e.target[id]];
      if (!a || !a.alive || a.hunters >= HUNTERS_PER_ANIMAL) continue;
      a.hunters++;
      if (--a.life > 0) continue;
      a.alive = false;
      const food = ANIMALS[a.kind].food;
      this.players[e.owner[id]].res.food += food;
      this.events.push({ t: 'hunted', owner: e.owner[id], kind: a.kind, food, x: a.x, y: a.y });
    }
  }


  private productionSystem(): void {
    const e = this.ents;
    const P = this.players.length;
    for (let i = 0; i < e.count; i++) e.workers[i] = 0;
    const completed: number[] = [];
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || !e.working[id]) continue;
      const b = e.target[id];
      if (e.task[id] === Task.Hunt) continue;
      if (e.task[id] === Task.Gather) e.workers[b]++;
      else if (e.task[id] === Task.Build && e.built[b]) {
        // Repair: one builder restores the full building over its build time.
        const def = ENTITY_DEFS[e.kind[b]];
        const full = this.maxHp(b);
        e.hp[b] = Math.min(full, e.hp[b] + Math.max(1, Math.floor(full / (def.time * TICK_HZ))));
      } else if (e.task[id] === Task.Build && !e.built[b]) {
        const full = this.maxHp(b);
        const need = this.buildNeed(e.kind[b]);
        e.progress[b] += 100 + this.players[e.owner[id]].levels.science * SCIENCE_BUILD_PCT;
        const hp = Math.floor(full / 10) + Math.floor(((full - Math.floor(full / 10)) * Math.min(need, e.progress[b])) / need);
        if (hp > e.hp[b]) e.hp[b] = hp;
        if (e.progress[b] >= need && !completed.includes(b)) completed.push(b);
      }
    }
    // Buildings that raise themselves (oil platforms at sea).
    for (let b = 0; b < e.count; b++) {
      if (!e.alive[b] || e.built[b] || !ENTITY_DEFS[e.kind[b]].selfBuild) continue;
      const def = ENTITY_DEFS[e.kind[b]];
      const need = this.buildNeed(e.kind[b]);
      e.progress[b] += 100;
      const hp = Math.floor(def.hp / 10) + Math.floor(((def.hp - Math.floor(def.hp / 10)) * Math.min(need, e.progress[b])) / need);
      if (hp > e.hp[b]) e.hp[b] = hp;
      if (e.progress[b] >= need && !completed.includes(b)) completed.push(b);
    }
    for (const b of completed) this.completeBuilding(b);

    // Gathering with per-player caps.
    for (let p = 0; p < P; p++) {
      const pl = this.players[p];
      for (const r of RESOURCES) pl.rawRates[r] = 0;
    }
    let markets = 0;
    for (let b = 0; b < e.count; b++) {
      if (!e.alive[b] || !e.built[b]) continue;
      const g = ENTITY_DEFS[e.kind[b]].gather;
      if (!g) continue;
      const crew = g.auto ? g.slots : Math.min(e.workers[b], g.slots);
      // Under nuclear embargo nobody trades with you: markets earn nothing.
      if (e.kind[b] === EntityKind.Market && this.embargoed(e.owner[b])) continue;
      if (e.kind[b] === EntityKind.Market) markets |= 1 << e.owner[b];
      if (crew) this.players[e.owner[b]].rawRates[g.resource] += crew * g.rate;
    }
    for (const a of this.players) {
      if (!a.offers || a.defeated || !(markets & (1 << a.id))) continue;
      for (const b of this.players) {
        if (!b.defeated && (a.offers & markets & (1 << b.id)) && (b.offers & (1 << a.id))) a.rawRates.wealth += PACT_RATE;
      }
    }
    this.huntingSystem();
    this.fishingSystem();
    this.ruinsSystem();
    this.rareIncome();
    for (let p = 0; p < P; p++) {
      const pl = this.players[p];
      for (const r of RESOURCES) {
        const cap = (pl.caps as Record<string, number>)[r];
        const rate = cap === undefined ? pl.rawRates[r] : Math.min(pl.rawRates[r], cap);
        pl.rates[r] = rate;
        pl.resAcc[r] += rate;
        const whole = Math.floor(pl.resAcc[r] / 600);
        if (whole) { pl.res[r] += whole; pl.resAcc[r] -= whole * 600; }
      }
    }
  }

  /**
   * Fishing boats find work on their own: an idle boat claims the nearest free
   * fish or whale, sails there and works it. A player's move order releases it.
   */
  private fishingSystem(): void {
    const e = this.ents;
    const deps = this.map.deposits;
    for (const [b] of this.fishing) if (!e.alive[b] || e.kind[b] !== EntityKind.FishingBoat) this.fishing.delete(b);
    const taken = new Set(this.fishing.values());
    for (let b = 0; b < e.count; b++) {
      if (!e.alive[b] || e.kind[b] !== EntityKind.FishingBoat) continue;
      if (e.order[b] === Order.Move && e.moving[b]) {
        // Sent elsewhere by its player.
        if (this.fishing.has(b)) { taken.delete(this.fishing.get(b)!); this.fishing.delete(b); }
        e.working[b] = 0;
        continue;
      }
      let d = this.fishing.get(b);
      if (d === undefined) {
        if (e.moving[b] || (this.tick + b) % 10) continue;
        let best = -1, bd = 40 * 40;
        const bx = e.x[b] / FP, by = e.y[b] / FP;
        deps.forEach((dep, i) => {
          if ((dep.kind !== DepositKind.Fish && dep.kind !== DepositKind.Whale) || taken.has(i)) return;
          // Not in enemy waters: attrition would sink the boat.
          const o = this.territory.ownerAt(dep.x, dep.y);
          if (o >= 0 && o !== e.owner[b] && this.isEnemy(e.owner[b], o)) return;
          const dd = (dep.x + 0.5 - bx) ** 2 + (dep.y + 0.5 - by) ** 2;
          if (dd < bd) { bd = dd; best = i; }
        });
        if (best < 0) continue;
        d = best;
        this.fishing.set(b, d);
        taken.add(d);
        e.order[b] = Order.None;
        this.startMove([b], [{ x: deps[d].x * FP + FP / 2, y: deps[d].y * FP + FP / 2 }]);
      }
      const dep = deps[d];
      const dx = e.x[b] - (dep.x * FP + FP / 2), dy = e.y[b] - (dep.y * FP + FP / 2);
      const close = dx * dx + dy * dy <= (FP * 3 / 2) * (FP * 3 / 2);
      e.working[b] = close ? 1 : 0;
      if (close) {
        const pl = this.players[e.owner[b]];
        if (dep.kind === DepositKind.Whale) { pl.rawRates.food += WHALE_FOOD; pl.rawRates.metal += WHALE_METAL; }
        else pl.rawRates.food += FISH_FOOD;
      } else if (!e.moving[b] && (this.tick + b) % 20 === 0) {
        this.startMove([b], [{ x: dep.x * FP + FP / 2, y: dep.y * FP + FP / 2 }]);
      }
    }
  }

  /** Ruins: the first land unit to reach them collects a bounty of its owner's scarcest resource. */
  private ruinsSystem(): void {
    if (this.tick % 5) return;
    const e = this.ents;
    const R = FP * 3 / 2;
    this.map.deposits.forEach((d, idx) => {
      if (d.kind !== DepositKind.Ruins || this.ruinsTaken.has(idx)) return;
      const cx = d.x * FP + FP / 2, cy = d.y * FP + FP / 2;
      for (let i = 0; i < e.count; i++) {
        if (!e.alive[i] || e.owner[i] < 0 || e.hidden[i]) continue;
        const def = ENTITY_DEFS[e.kind[i]];
        if (def.building || def.air || def.naval) continue;
        const dx = e.x[i] - cx, dy = e.y[i] - cy;
        if (dx * dx + dy * dy > R * R) continue;
        const pl = this.players[e.owner[i]];
        const pool: (keyof ResourceBag)[] = ['food', 'timber', 'wealth'];
        if (pl.age >= 1) pool.push('metal');
        if (pl.age >= 5) pool.push('oil');
        let res = pool[0];
        for (const r of pool) if (pl.res[r] < pl.res[res]) res = r;
        const amount = 100 + 50 * pl.age + 25 * pl.levels.science;
        pl.res[res] += amount;
        this.ruinsTaken.add(idx);
        this.events.push({ t: 'ruin', owner: e.owner[i], index: idx, res, amount, x: cx, y: cy });
        return;
      }
    });
  }

  /** Captured cities count down to joining their new nation; lost capitals count down to their nation's fall. */
  private assimilationSystem(): void {
    for (let p = 0; p < this.capitalLost.length; p++) {
      const c = this.capitalLost[p];
      if (!c || this.tick < c.until) continue;
      const holder = this.ents.alive[c.city] ? this.ents.owner[c.city] : -1;
      this.fallNation(p, holder !== p ? holder : -1);
    }
    if (!this.assimilating.size) return;
    let joined = false;
    for (const [id, left] of this.assimilating) {
      if (left > 1) { this.assimilating.set(id, left - 1); continue; }
      this.assimilating.delete(id);
      joined = true;
      const e = this.ents;
      this.events.push({ t: 'assimilated', id, owner: e.owner[id], x: e.x[id], y: e.y[id] });
    }
    if (joined) this.recomputeTerritory();
  }

  /** Count sites by team. A tie at the deadline is settled by the lowest team number. */
  private checkObjective(): void {
    const mode = this.setup.objective;
    if (mode !== 'dominion' && mode !== 'wonders') return;
    const totals = new Map<number, number>();
    const add = (owner: number) => {
      const p = this.players[owner];
      if (!p || p.defeated) return;
      const team = p.setup.team;
      totals.set(team, (totals.get(team) ?? 0) + 1);
    };
    let goal = 2;
    if (mode === 'dominion') {
      let total = 0;
      for (const d of this.map.deposits) if (RARE_INCOME[d.kind]) {
        total++;
        add(this.territory.ownerAt(d.x, d.y));
      }
      goal = (total >> 1) + 1;
    } else {
      const e = this.ents;
      for (let i = 0; i < e.count; i++) if (e.alive[i] && e.built[i] && ENTITY_DEFS[e.kind[i]].wonder) add(e.owner[i]);
    }
    for (const p of this.players) {
      const team = p.setup.team;
      p.sites = totals.get(team) ?? 0;
      p.held = p.sites >= goal ? p.held + 1 : 0;
      if (p.held >= HOLD_SECONDS && (this.winnerTeam < 0 || team < this.winnerTeam)) this.winnerTeam = team;
    }
    if (this.winnerTeam >= 0) this.events.push({ t: 'victory', team: this.winnerTeam, reason: mode });
  }

  /** Rare resources pay whoever holds the land they lie on. */
  private rareIncome(): void {
    const c = this.rareCache;
    if (c.version !== this.territory.version) {
      c.version = this.territory.version;
      c.owner = this.map.deposits.map((d) => (RARE_INCOME[d.kind] ? this.territory.ownerAt(d.x, d.y) : -1));
    }
    this.map.deposits.forEach((d, i) => {
      const o = c.owner[i];
      if (o < 0 || !this.players[o] || this.players[o].defeated) return;
      const inc = RARE_INCOME[d.kind]!;
      for (const r in inc) this.players[o].rawRates[r as keyof ResourceBag] += inc[r as keyof ResourceBag]!;
    });
  }

  private completeBuilding(b: number) {
    const e = this.ents;
    const def = ENTITY_DEFS[e.kind[b]];
    e.built[b] = 1;
    e.hp[b] = this.maxHp(b);
    if (def.wonder) {
      this.refreshMods(e.owner[b]);
      this.events.push({ t: 'wonder', owner: e.owner[b], kind: e.kind[b], x: e.x[b], y: e.y[b] });
    }
    if (def.border) this.recomputeTerritory();
    if (e.kind[b] === EntityKind.WoodCamp) this.computeCampSpots(b);
    const builders: number[] = [];
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.task[i] === Task.Build && e.target[i] === b) builders.push(i);
    for (const id of builders) {
      if (def.gather) this.assignTask(id, b);
      else this.clearTask(id);
    }
  }

  /** Free tiles next to forest near a camp, nearest first: where its woodcutters stand. */
  private computeCampSpots(b: number) {
    const e = this.ents;
    const S = this.map.size;
    const cx = Math.floor(e.x[b] / FP), cy = Math.floor(e.y[b] / FP);
    const r = FOREST_RANGE + 2;
    const cand: [number, number, number][] = [];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx, y = cy + dy;
        if (this.grid.blocked(x, y)) continue;
        let nearForest = false;
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + ox, ny = y + oy;
          if (nx >= 0 && ny >= 0 && nx < S && ny < S && this.map.forest[ny * S + nx]) nearForest = true;
        }
        if (nearForest) cand.push([dx * dx + dy * dy, x, y]);
      }
    }
    cand.sort((a, b2) => a[0] - b2[0] || a[2] - b2[2] || a[1] - b2[1]);
    const spots: number[] = [];
    for (const [, x, y] of cand.slice(0, ENTITY_DEFS[e.kind[b]].gather!.slots)) spots.push(x * FP + FP / 2, y * FP + FP / 2);
    this.campSpots.set(b, spots);
  }

  private trainingSystem(): void {
    const e = this.ents;
    for (const [b, q] of [...this.trainQueues.entries()].sort((a, c) => a[0] - c[0])) {
      if (!e.alive[b]) { this.trainQueues.delete(b); continue; }
      if (!e.built[b] || !q.length) continue;
      const kind = q[0];
      const owner = e.owner[b];
      // Units wait while you are at the population cap.
      if (!isTech(kind) && this.population(owner) >= this.popCap(owner)) continue;
      const need = isTech(kind) ? this.itemTime(kind) * TICK_HZ : Math.ceil((this.itemTime(kind) * TICK_HZ * this.players[owner].mods.trainPct) / 100);
      if (++e.trainProgress[b] < need) continue;
      e.trainProgress[b] = 0;
      q.shift();
      if (!q.length) this.trainQueues.delete(b);
      if (isTech(kind)) {
        this.applyTech(owner, kind);
        continue;
      }
      if (kind === EntityKind.Nuke || kind === EntityKind.Rocket) {
        const store = kind === EntityKind.Nuke ? this.nukes : this.rockets;
        store.set(b, (store.get(b) ?? 0) + 1);
        continue;
      }
      // Exit on the side facing the rally point (south by default).
      const [x0, y0, x1, y1] = this.footRectFp(b);
      let ex = (x0 + x1) >> 1, ey = y1 + (FP >> 1);
      if (e.hasRally[b]) {
        ex = Math.min(Math.max(e.rallyX[b], x0 - (FP >> 1)), x1 + (FP >> 1));
        ey = Math.min(Math.max(e.rallyY[b], y0 - (FP >> 1)), y1 + (FP >> 1));
      }
      if (ENTITY_DEFS[kind].naval) {
        // Launch on the nearest water next to the dock.
        const spot = this.landingSpot((x0 + x1) >> 1, (y0 + y1) >> 1);
        if (spot) { ex = spot.x; ey = spot.y; }
      }
      if (ENTITY_DEFS[kind].air && !ENTITY_DEFS[kind].heli) { ex = e.x[b]; ey = e.y[b]; }
      const u = this.spawnAt(kind, e.owner[b], ex, ey);
      if (ENTITY_DEFS[kind].air && !ENTITY_DEFS[kind].heli) this.park(u, b);
      this.players[e.owner[b]].stats.unitsTrained++;
      if (e.hasRally[b] && !e.landed[u]) {
        // Rally onto one of your gather buildings puts the new citizen to work.
        const rb = this.buildingAt(e.rallyX[b], e.rallyY[b], e.owner[b]);
        if (rb >= 0 && ENTITY_DEFS[kind].builder) this.assignTask(u, rb);
        else this.startMove([u], [{ x: e.rallyX[b], y: e.rallyY[b] }]);
      }
    }
  }

  /** Own building whose footprint contains the fixed-point point, or -1. */
  buildingAt(x: number, y: number, owner: number): number {
    const e = this.ents;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.owner[i] !== owner || !ENTITY_DEFS[e.kind[i]].building) continue;
      const [x0, y0, x1, y1] = this.footRectFp(i);
      if (x >= x0 && x < x1 && y >= y0 && y < y1) return i;
    }
    return -1;
  }

  // ------------------------------------------------------------------ aircraft

  /** Split a selection by how it moves: land, sea, air. */
  private domains(ids: number[]): number[][] {
    const e = this.ents;
    const land: number[] = [], sea: number[] = [], air: number[] = [];
    for (const id of ids) {
      const d = ENTITY_DEFS[e.kind[id]];
      (d.air ? air : d.naval ? sea : land).push(id);
    }
    return [land, sea, air];
  }

  /** Parked planes with enough fuel take off for a new order. */
  private takeOff(ids: number[]) {
    const e = this.ents;
    for (const id of ids) {
      const d = ENTITY_DEFS[e.kind[id]];
      if (!d.air || d.heli) continue;
      e.returning[id] = 0;
      if (e.landed[id] && e.fuel[id] * 10 >= (d.fuel ?? 0) * TICK_HZ * 3) e.landed[id] = 0;
    }
  }

  /** Park a plane on an airbase apron (slots in a ring). */
  private park(id: number, base: number) {
    const e = this.ents;
    let n = 0;
    for (let i = 0; i < e.count; i++) if (i !== id && e.alive[i] && e.landed[i] && e.owner[i] === e.owner[id] && Math.abs(e.x[i] - e.x[base]) + Math.abs(e.y[i] - e.y[base]) < 4 * FP) n++;
    // Parking bays on the apron (tenths of a tile): front row, then the row behind, clear of the hangar.
    const bays = [[0, 11], [-9, 11], [9, 11], [-9, 3], [0, 3], [9, 3], [12, -4], [-12, -4], [4, -4], [-4, -4]];
    const [ox, oy] = bays[n % bays.length];
    e.x[id] = e.x[base] + Math.trunc((ox * FP) / 10);
    e.y[id] = e.y[base] + Math.trunc((oy * FP) / 10);
    e.landed[id] = 1;
    e.returning[id] = 0;
    e.moving[id] = 0;
    e.order[id] = Order.None;
    e.attackTarget[id] = -1;
    this.paths.delete(id);
  }

  /** The airbase a landed plane is parked at (-1 if none). */
  private parkedAt(id: number): number {
    const e = this.ents;
    for (let b = 0; b < e.count; b++) {
      if (!e.alive[b] || e.kind[b] !== EntityKind.Airbase || e.owner[b] !== e.owner[id]) continue;
      if (Math.abs(e.x[b] - e.x[id]) <= 2 * FP && Math.abs(e.y[b] - e.y[id]) <= 2 * FP) return b;
    }
    return -1;
  }

  private nearestAirbase(id: number): number {
    const e = this.ents;
    let best = -1, bd = Infinity;
    for (let b = 0; b < e.count; b++) {
      if (!e.alive[b] || e.kind[b] !== EntityKind.Airbase || !e.built[b] || e.owner[b] !== e.owner[id]) continue;
      const dx = (e.x[b] - e.x[id]) / FP, dy = (e.y[b] - e.y[id]) / FP;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  /** Fuel, the trip home, landing and refuelling. */
  private airSystem(): void {
    const e = this.ents;
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id]) continue;
      const d = ENTITY_DEFS[e.kind[id]];
      if (!d.air || d.heli) continue;
      const full = Math.round((d.fuel ?? 0) * TICK_HZ);
      if (e.landed[id]) {
        e.fuel[id] = Math.min(full, e.fuel[id] + Math.max(1, Math.floor(full / 60)));
        continue;
      }
      e.fuel[id]--;
      const base = this.nearestAirbase(id);
      if (e.fuel[id] <= 0 && base < 0) { this.kill(id, -1); continue; } // out of fuel with nowhere to land
      if (e.returning[id]) {
        if (base < 0) continue;
        const dx = e.x[base] - e.x[id], dy = e.y[base] - e.y[id];
        if (dx * dx + dy * dy <= (2 * FP) * (2 * FP) || !e.moving[id]) {
          if (dx * dx + dy * dy <= (3 * FP) * (3 * FP)) this.park(id, base);
          else this.startMove([id], [{ x: e.x[base], y: e.y[base] }]);
        }
        continue;
      }
      // Planes circle over their spot (fighting whatever comes close) until fuel runs low.
      const needed = base >= 0 ? this.flightTicks(id, base) + 20 : 0;
      if (base >= 0 && e.fuel[id] <= needed) {
        e.returning[id] = 1;
        e.attackTarget[id] = -1;
        e.order[id] = Order.Move;
        this.startMove([id], [{ x: e.x[base], y: e.y[base] }]);
      }
    }
  }

  /** Ticks to fly from an aircraft to a building. */
  private flightTicks(id: number, b: number): number {
    const e = this.ents;
    const dx = e.x[b] - e.x[id], dy = e.y[b] - e.y[id];
    return Math.ceil(isqrt(dx * dx + dy * dy) / Math.max(1, e.speed[id]));
  }

  // ------------------------------------------------------------------ transports

  /** Cancel a walk to a transport (the unit got another order). */
  private leaveBoarding(id: number) {
    const e = this.ents;
    if (!e.hidden[id]) e.carrier[id] = -1;
  }

  /** Water tile next to land, as close as possible to a fixed-point shore target. */
  private landingSpot(x: number, y: number, waterRegion = -1, maxR = 14): Waypoint | null {
    const tx = Math.floor(x / FP), ty = Math.floor(y / FP);
    const wg = this.waterGrid, lg = this.grid;
    for (let r = 0; r <= maxR; r++) {
      let best: Waypoint | null = null, bd = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const wx = tx + dx, wy = ty + dy;
          if (wg.blocked(wx, wy)) continue;
          if (waterRegion >= 0 && wg.region(wx, wy) !== waterRegion) continue;
          const shore = !lg.blocked(wx + 1, wy) || !lg.blocked(wx - 1, wy) || !lg.blocked(wx, wy + 1) || !lg.blocked(wx, wy - 1);
          if (!shore) continue;
          const d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = { x: wx * FP + FP / 2, y: wy * FP + FP / 2 }; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  private transportSystem(): void {
    const e = this.ents;
    // Boarding: walk to the shore next to the transport, then step aboard.
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.hidden[id] || e.carrier[id] < 0) continue;
      const t = e.carrier[id];
      const def = ENTITY_DEFS[e.kind[t]];
      if (!e.alive[t] || e.owner[t] !== e.owner[id] || !def.capacity) { e.carrier[id] = -1; continue; }
      const load = this.cargo.get(t) ?? [];
      if (load.length >= def.capacity) { e.carrier[id] = -1; this.halt(id); continue; }
      const dx = e.x[t] - e.x[id], dy = e.y[t] - e.y[id];
      const reach = e.radius[t] + e.radius[id] + FP + (FP >> 1);
      if (dx * dx + dy * dy <= reach * reach) {
        e.hidden[id] = 1;
        e.moving[id] = 0;
        e.order[id] = Order.None;
        this.paths.delete(id);
        this.releaseFlow(id);
        load.push(id);
        this.cargo.set(t, load);
        continue;
      }
      if (e.chaseTimer[id] > 0) { e.chaseTimer[id]--; continue; }
      e.chaseTimer[id] = 20;
      if (e.moving[id]) continue;
      // Walk to the beach beside the transport, if it is at our shore.
      const myRegion = this.grid.region(Math.floor(e.x[id] / FP), Math.floor(e.y[id] / FP));
      const f = this.grid.nearestFree(Math.floor(e.x[t] / FP), Math.floor(e.y[t] / FP), 3);
      if (f && this.grid.region(f[0], f[1]) === myRegion) this.startMove([id], [{ x: f[0] * FP + FP / 2, y: f[1] * FP + FP / 2 }]);
    }
    // Carried units ride along.
    for (const [t, load] of this.cargo) {
      for (const u of load) { e.x[u] = e.x[t]; e.y[u] = e.y[t]; }
    }
    // Landing: once the transport stops at the shore, put everyone ashore.
    for (const [t, target] of [...this.unloadAt.entries()].sort((a, b) => a[0] - b[0])) {
      if (!e.alive[t]) { this.unloadAt.delete(t); continue; }
      if (e.moving[t]) continue;
      this.unloadAt.delete(t);
      const load = this.cargo.get(t);
      if (!load || !load.length) continue;
      const tx = Math.floor(e.x[t] / FP), ty = Math.floor(e.y[t] / FP);
      const dropped: number[] = [];
      for (const u of load) {
        const f = this.grid.nearestFree(tx, ty, 4);
        if (!f) break;
        e.hidden[u] = 0;
        e.carrier[u] = -1;
        e.x[u] = f[0] * FP + FP / 2;
        e.y[u] = f[1] * FP + FP / 2;
        e.guardX[u] = e.x[u];
        e.guardY[u] = e.y[u];
        dropped.push(u);
      }
      const left = load.filter((u) => !dropped.includes(u));
      if (left.length) this.cargo.set(t, left);
      else this.cargo.delete(t);
      if (!dropped.length) {
        // Stalled away from the shore: try the nearest beach from here, a few times.
        const tries = (this.unloadTries.get(t) ?? 0) + 1;
        this.unloadTries.set(t, tries);
        const spot = tries <= 3 ? this.landingSpot(e.x[t], e.y[t], this.waterGrid.region(tx, ty), 30) : null;
        if (spot) {
          this.unloadAt.set(t, target);
          this.startMove([t], [spot]);
        }
      }
      if (dropped.length) {
        const ids = dropped.sort((a, b) => a - b);
        const slots = this.formationSlots(ids, target.x, target.y);
        for (const id of ids) e.order[id] = Order.Move;
        this.startMove(ids, slots);
      }
    }
  }

  // ------------------------------------------------------------------ bonuses, wonders, nukes, score

  /** Caps and city limit from research and modifiers. */
  private applyMods(player: number) {
    const pl = this.players[player];
    for (const r of Object.keys(BASE_CAPS) as CappedResource[]) {
      pl.caps[r] = Math.floor(((BASE_CAPS[r] + CAP_STEP[r] * pl.levels.commerce) * pl.mods.capPct) / 100);
    }
    pl.cityLimit = CITY_LIMIT_START + pl.levels.civic + pl.mods.cityBonus;
  }

  /** Rebuild a player's modifiers after a wonder is finished or lost. */
  private refreshMods(player: number) {
    const e = this.ents;
    const owned: EntityKind[] = [];
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === player && e.built[i] && ENTITY_DEFS[e.kind[i]].wonder) owned.push(e.kind[i]);
    const pl = this.players[player];
    const border = pl.mods.borderBonus;
    pl.mods = computeMods(pl.setup.nation, owned, pl.setup.ai ? pl.setup.difficulty : undefined);
    this.applyMods(player);
    if (pl.mods.borderBonus !== border) this.recomputeTerritory();
  }

  /** Each wonder can stand only once in the world (finished or under construction). */
  wonderTaken(kind: number): boolean {
    const e = this.ents;
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.kind[i] === kind) return true;
    return false;
  }

  /** A new age turns every air defence into the age's own (keeping its health share). */
  private upgradeAirDefense(player: number): void {
    const to = airDefenseFor(this.players[player].age);
    if (to === null) return;
    const e = this.ents;
    const td = ENTITY_DEFS[to];
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.owner[i] !== player || !AIR_DEFENSES.includes(e.kind[i]) || e.kind[i] === to) continue;
      const from = ENTITY_DEFS[e.kind[i]];
      e.hp[i] = Math.max(1, Math.floor((e.hp[i] * td.hp) / from.hp));
      e.kind[i] = to;
    }
  }

  /** Launches allowed before the world ends (see armageddonLimit). */
  doomsdayLimit(): number {
    const teams = new Set(this.players.map((p) => p.setup.team)).size;
    const shields = this.players.filter((p) => p.techs.includes(MISSILE_SHIELD)).length;
    return armageddonLimit(this.players.length, teams, shields);
  }

  /** Missiles counted against a player when pricing the next: those stored and queued, and nukes already fired. */
  rampCount(player: number, kind: EntityKind.Rocket | EntityKind.Nuke): number {
    const e = this.ents;
    const store = kind === EntityKind.Nuke ? this.nukes : this.rockets;
    let n = kind === EntityKind.Nuke ? this.players[player].nukesFired : 0;
    for (const [b, c] of store) if (e.alive[b] && e.owner[b] === player) n += c;
    for (const [b, q] of this.trainQueues) if (e.alive[b] && e.owner[b] === player) for (const k of q) if (k === kind) n++;
    return n;
  }

  /** Under nuclear embargo (the Space Program keeps trade open). */
  embargoed(player: number): boolean {
    const pl = this.players[player];
    if (pl.embargoUntil <= this.tick) return false;
    const e = this.ents;
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.built[i] && e.owner[i] === player && e.kind[i] === EntityKind.SpaceProgram) return false;
    return true;
  }

  private launch(silo: number, x: number, y: number, missile: 'rocket' | 'nuke') {
    const e = this.ents;
    const owner = e.owner[silo];
    const kind = missile === 'rocket' ? EntityKind.Rocket : EntityKind.Nuke;
    const store = kind === EntityKind.Nuke ? this.nukes : this.rockets;
    const n = store.get(silo) ?? 0;
    if (!n || this.peaceTicksLeft()) return;
    const spec = missileSpec(kind, this.players[owner].age, this.players[owner].levels.military);
    if (spec.nuclear && missileBlock(kind, this.players[owner].levels.military, this.tick, this.setup.nukesAfter)) return;
    const dx = x - e.x[silo], dy = y - e.y[silo];
    const dist = isqrt(dx * dx + dy * dy);
    // Conventional missiles only reach so far from their silo.
    if (spec.range && dist > spec.range * FP) return;
    store.set(silo, n - 1);
    const ticks = spec.speed ? spec.flightTicks + Math.ceil(dist / Math.round(spec.speed * FP)) : spec.flightTicks;
    this.strikes.push({ owner, x, y, ticks, spec });
    if (spec.nuclear) {
      this.doomsday++;
      this.players[owner].nukesFired++;
      // The rest of the world stops trading with the launcher's whole team: two more minutes per launch.
      const team = this.players[owner].setup.team;
      for (const p of this.players) {
        if (p.setup.team === team) p.embargoUntil = Math.max(p.embargoUntil, this.tick) + EMBARGO_TICKS;
      }
    }
    this.events.push({ t: 'launch', owner, x: e.x[silo], y: e.y[silo], tx: x, ty: y, ticks, missile: spec.nuclear ? 'nuke' : spec.speed ? 'cruise' : 'rocket' });
  }

  private strikeSystem(): void {
    if (!this.strikes.length) return;
    const keep: typeof this.strikes = [];
    for (const st of this.strikes) {
      if (--st.ticks > 0) { keep.push(st); continue; }
      const spec = st.spec;
      // A Missile Shield stops any other nation's missile over its land.
      const tx = Math.floor(st.x / FP), ty = Math.floor(st.y / FP);
      const landOwner = tx >= 0 && ty >= 0 && tx < this.map.size && ty < this.map.size ? this.territory.ownerAt(tx, ty) : -1;
      if (landOwner >= 0 && landOwner !== st.owner && this.players[landOwner].techs.includes(MISSILE_SHIELD) && !this.players[landOwner].defeated) {
        this.events.push({ t: 'intercept', owner: st.owner, shield: landOwner, x: st.x, y: st.y });
        continue;
      }
      this.events.push(spec.nuclear
        ? { t: 'nuke', owner: st.owner, x: st.x, y: st.y, radius: spec.radius }
        : { t: 'blast', owner: st.owner, x: st.x, y: st.y });
      const e = this.ents;
      const r = Math.round(spec.radius * FP);
      for (let i = 0; i < e.count; i++) {
        if (!e.alive[i] || e.hidden[i]) continue;
        const dx = e.x[i] - st.x, dy = e.y[i] - st.y;
        const d2 = dx * dx + dy * dy;
        // Buildings are struck anywhere on their footprint.
        const def = ENTITY_DEFS[e.kind[i]];
        const reach = r + (def.building ? (def.footprint * FP) >> 1 : 0);
        if (d2 > reach * reach) continue;
        let dmg: number;
        if (spec.nuclear) {
          // Units vanish; buildings lose a share of their structure (siege damage: cities are razed, not captured).
          dmg = def.building ? Math.max(1, Math.floor((this.maxHp(i) * spec.buildingPct) / 100)) : e.hp[i];
        } else {
          // Conventional: full force at the centre, half at the rim.
          const d = Math.min(isqrt(d2), reach);
          dmg = spec.damage - Math.floor((spec.damage * d) / (2 * Math.max(1, reach)));
        }
        this.damage(i, dmg, -1, st.owner, true);
      }
    }
    this.strikes = keep;
    if (this.doomsday >= this.doomsdayLimit() && !this.strikes.some((s) => s.spec.nuclear) && this.winnerTeam === -1) {
      this.winnerTeam = -2;
      this.events.push({ t: 'armageddon' });
    }
  }

  /** Score: what you built, hold, learned and destroyed. */
  score(player: number): number {
    const e = this.ents;
    const p = this.players[player];
    let units = 0, buildings = 0, wonders = 0, cities = 0;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.owner[i] !== player) continue;
      const d = ENTITY_DEFS[e.kind[i]];
      if (!d.building) units++;
      else if (e.built[i]) {
        buildings++;
        if (d.wonder) wonders++;
        if (e.kind[i] === EntityKind.City) cities++;
      }
    }
    return units * 4 + buildings * 8 + cities * 60 + wonders * 500 + p.age * 150 + p.techs.length * 15 +
      p.stats.kills * 2 + p.stats.buildingsRazed * 10 + p.stats.citiesCaptured * 120;
  }

  /** Time is up: the team with the highest total score wins. */
  private endOnScore() {
    const totals = new Map<number, number>();
    for (const p of this.players) if (!p.defeated) totals.set(p.setup.team, (totals.get(p.setup.team) ?? 0) + this.score(p.id));
    let best = -1, bestScore = -1;
    for (const [team, sc] of [...totals].sort((a, b) => a[0] - b[0])) if (sc > bestScore) { bestScore = sc; best = team; }
    this.winnerTeam = best;
    this.events.push({ t: 'victory', team: best, reason: 'score' });
  }

  // ------------------------------------------------------------------ research

  buildNeed(kind: number): number {
    return ENTITY_DEFS[kind].time * TICK_HZ * 100;
  }

  itemTime(kind: number): number {
    return isTech(kind) ? TECHS[kind].time : ENTITY_DEFS[kind].time;
  }

  /** What `kind` costs `player` now (`refund`: what the last one queued cost, for a cancel). */
  itemCost(player: number, kind: number, refund = false): Cost {
    const m = this.players[player].mods;
    if (isTech(kind)) return scaleCost(techCost(TECHS[kind], this.players[player].levels.science), m.researchPct);
    const d = ENTITY_DEFS[kind];
    // Every air defence you own makes the next a little dearer (as RoN's lookouts do).
    if (AIR_DEFENSES.includes(kind)) {
      const e = this.ents;
      let n = 0;
      for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === player && AIR_DEFENSES.includes(e.kind[i])) n++;
      n = Math.max(0, n - (refund ? 1 : 0));
      return { timber: (d.cost.timber ?? 0) + 25 * n, metal: (d.cost.metal ?? 0) + 25 * n };
    }
    if (isMissile(kind)) return rampedCost(missileSpec(kind, this.players[player].age, this.players[player].levels.military), Math.max(0, this.rampCount(player, kind) - (refund ? 1 : 0)));
    let pct = 100;
    if (kind === EntityKind.City) pct = m.cityCostPct;
    else if (d.line && m.lineCostPct[d.line]) pct = m.lineCostPct[d.line]!;
    else if ((d.naval || kind === EntityKind.Dock) && m.lineCostPct.naval) pct = m.lineCostPct.naval;
    return pct === 100 ? d.cost : scaleCost(d.cost, pct);
  }

  population(player: number): number {
    const e = this.ents;
    let n = 0;
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === player && e.radius[i] > 0) n++;
    return n;
  }

  popCap(player: number): number {
    const p = this.players[player];
    return POP_BASE + p.levels.military * POP_PER_MILITARY + p.mods.popBonus;
  }

  /** Research queued anywhere by this player. */
  researching(player: number): Set<number> {
    const out = new Set<number>();
    for (const [b, q] of this.trainQueues) {
      if (this.ents.owner[b] !== player) continue;
      for (const k of q) if (isTech(k)) out.add(k);
    }
    return out;
  }

  /**
   * Lines past their last age (cavalry from the Industrial age) are refitted into
   * their successor's current tier: units in the field keep their health share,
   * and queued units come out as the new kind.
   */
  private retireLines(player: number) {
    const pl = this.players[player];
    const e = this.ents;
    const refit = (kind: EntityKind): EntityKind | null => {
      const d = ENTITY_DEFS[kind];
      if (!d.line || d.lastAge === undefined || pl.age <= d.lastAge || !d.successor) return null;
      return pl.tiers[d.successor];
    };
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.owner[i] !== player) continue;
      const to = refit(e.kind[i]);
      if (to === null) continue;
      const from = ENTITY_DEFS[e.kind[i]], def = ENTITY_DEFS[to];
      e.hp[i] = Math.max(1, Math.floor((e.hp[i] * def.hp) / from.hp));
      e.kind[i] = to;
      e.speed[i] = Math.round((def.speed * FP * (pl.mods.lineSpeedPct[def.line!] ?? 100)) / (TICK_HZ * 100));
      this.pace.delete(i);
      e.radius[i] = Math.round(def.radius * FP);
    }
    for (const [b, q] of this.trainQueues) {
      if (e.owner[b] !== player) continue;
      for (let k = 0; k < q.length; k++) if (!isTech(q[k])) q[k] = refit(q[k]) ?? q[k];
    }
  }

  /** Whether `tech` can be queued now at a building of kind `at`. */
  canResearch(player: number, at: number, tech: number): boolean {
    const t = TECHS[tech];
    const pl = this.players[player];
    if (!t || t.at !== at || pl.age < t.age) return false;
    if (pl.techs.includes(tech) || this.researching(player).has(tech)) return false;
    if (t.type === 'age') return pl.age === t.age;
    if (t.type === 'line') return pl.levels[t.line!] === t.level! - 1;
    if (t.type === 'upgrade') return pl.tiers[t.unitLine!] === t.from && (ENTITY_DEFS[t.to!].lastAge ?? 99) >= pl.age;
    if (t.type === 'shield') return pl.levels.military >= MAX_LINE_LEVEL;
    return false;
  }

  private applyTech(player: number, tech: number): void {
    const t = TECHS[tech];
    const pl = this.players[player];
    const at = pl.techs.findIndex((x) => x > tech);
    if (at < 0) pl.techs.push(tech);
    else pl.techs.splice(at, 0, tech);
    if (t.type === 'age') {
      // Cities grow with the age, keeping their share of health.
      const e = this.ents;
      const cities: [number, number][] = [];
      for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === player && e.kind[i] === EntityKind.City) cities.push([i, this.maxHp(i)]);
      pl.age = t.age + 1;
      for (const [i, before] of cities) e.hp[i] = Math.max(1, Math.floor((e.hp[i] * this.maxHp(i)) / before));
      this.retireLines(player);
      this.upgradeAirDefense(player);
    } else if (t.type === 'line') {
      const line = t.line!;
      pl.levels[line] = t.level!;
      if (line === 'civic' || line === 'commerce') this.applyMods(player);
      if (line === 'civic') this.recomputeTerritory();
    } else if (t.type === 'upgrade') {
      pl.tiers[t.unitLine!] = t.to!;
      // Every existing unit of the line upgrades in place, keeping its health share.
      const e = this.ents;
      const to = ENTITY_DEFS[t.to!];
      for (let i = 0; i < e.count; i++) {
        if (!e.alive[i] || e.owner[i] !== player || ENTITY_DEFS[e.kind[i]].line !== t.unitLine) continue;
        const from = ENTITY_DEFS[e.kind[i]];
        if ((from.tier ?? 0) >= (to.tier ?? 0)) continue;
        e.hp[i] = Math.max(1, Math.floor((e.hp[i] * to.hp) / from.hp));
        e.kind[i] = to.kind;
        e.speed[i] = Math.round((to.speed * FP * (pl.mods.lineSpeedPct[to.line!] ?? 100)) / (TICK_HZ * 100));
        this.pace.delete(i);
        e.radius[i] = Math.round(to.radius * FP);
      }
      for (const q of this.trainQueues.values()) {
        for (let k = 0; k < q.length; k++) if (!isTech(q[k]) && ENTITY_DEFS[q[k]].line === t.unitLine) q[k] = t.to!;
      }
    }
    this.events.push({ t: 'tech', owner: player, tech });
  }

  // ------------------------------------------------------------------ combat

  /** Ticks of the no-attack period still to run (0 once it is over, or with none set). */
  peaceTicksLeft(): number {
    return Math.max(0, (this.setup.peaceMinutes ?? 0) * 60 * TICK_HZ - this.tick);
  }

  isEnemy(a: number, b: number): boolean {
    if (a < 0 || b < 0 || a === b) return false;
    return this.players[a].setup.team !== this.players[b].setup.team;
  }

  /** Spatial hash of units (1-tile cells), rebuilt every tick. */
  private buildHash(): void {
    const e = this.ents;
    const S = this.map.size;
    const head = this.cellHead;
    head.fill(-1);
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.radius[id] === 0 || e.hidden[id]) continue;
      const c = Math.floor(e.y[id] / FP) * S + Math.floor(e.x[id] / FP);
      if (c < 0 || c >= head.length) continue;
      this.cellNext[id] = head[c];
      head[c] = id;
    }
  }

  gridOf(id: number): PassGrid {
    return ENTITY_DEFS[this.ents.kind[id]].naval ? this.waterGrid : this.grid;
  }

  private pfOf(id: number): Pathfinder {
    return ENTITY_DEFS[this.ents.kind[id]].naval ? this.waterPathfinder : this.pathfinder;
  }

  /** Edge-to-edge distance between two entities (fixed-point). */
  private gap(a: number, b: number): number {
    const e = this.ents;
    if (ENTITY_DEFS[e.kind[b]].building) {
      const [x0, y0, x1, y1] = this.footRectFp(b);
      const dx = Math.max(x0 - e.x[a], 0, e.x[a] - x1);
      const dy = Math.max(y0 - e.y[a], 0, e.y[a] - y1);
      return Math.max(0, isqrt(dx * dx + dy * dy) - e.radius[a]);
    }
    if (ENTITY_DEFS[e.kind[a]].building) return this.gap(b, a);
    const dx = e.x[b] - e.x[a], dy = e.y[b] - e.y[a];
    return Math.max(0, isqrt(dx * dx + dy * dy) - e.radius[a] - e.radius[b]);
  }

  private validTarget(a: number, t: number): boolean {
    const e = this.ents;
    return t >= 0 && t < e.count && e.alive[t] === 1 && !e.hidden[t] && this.isEnemy(e.owner[a], e.owner[t]) && this.canHit(a, t) && !this.peaceTicksLeft();
  }

  /**
   * Who can hit whom: melee cannot reach ships; planes are hit only by
   * anti-air (flak, fighters, SAMs, modern warships); helicopters also by
   * any ranged unit; parked planes cannot be hit; bombers only hit the ground.
   */
  canHit(a: number, t: number): boolean {
    const e = this.ents;
    const ad = ENTITY_DEFS[e.kind[a]], td = ENTITY_DEFS[e.kind[t]];
    if (e.landed[t]) return false;
    if (ad.airOnly && !td.air) return false;
    const range = ad.attack?.range ?? 0;
    if (td.air) {
      if (ad.antiAir) return true;
      return !!td.heli && range >= 1 && !ad.air && ad.armor !== 'siege';
    }
    return !(td.naval && !ad.naval && !ad.air && range < 1);
  }

  /**
   * Nearest enemy within `radius` tiles. Units first (siege prefers buildings);
   * ties broken by id so every client picks the same one.
   */
  private acquire(a: number, radius: number): number {
    if (this.peaceTicksLeft()) return -1;
    const e = this.ents;
    const def = ENTITY_DEFS[e.kind[a]];
    const S = this.map.size;
    const r2 = radius * FP * radius * FP;
    const cx = Math.floor(e.x[a] / FP), cy = Math.floor(e.y[a] / FP);
    let bestU = -1, bestUD = r2 + 1;
    const preferBuildings = def.armor === 'siege';
    if (!preferBuildings) {
      for (let gy = cy - radius; gy <= cy + radius; gy++) {
        if (gy < 0 || gy >= S) continue;
        for (let gx = cx - radius; gx <= cx + radius; gx++) {
          if (gx < 0 || gx >= S) continue;
          for (let j = this.cellHead[gy * S + gx]; j !== -1; j = this.cellNext[j]) {
            if (!this.isEnemy(e.owner[a], e.owner[j]) || !this.canHit(a, j)) continue;
            const dx = e.x[j] - e.x[a], dy = e.y[j] - e.y[a];
            const d = dx * dx + dy * dy;
            if (d < bestUD || (d === bestUD && j < bestU)) { bestUD = d; bestU = j; }
          }
        }
      }
      if (bestU >= 0) return bestU;
    }
    let bestB = -1, bestBD = radius * FP + 1;
    for (let j = 0; j < e.count; j++) {
      if (!e.alive[j] || !ENTITY_DEFS[e.kind[j]].building || !this.isEnemy(e.owner[a], e.owner[j])) continue;
      const d = this.gap(a, j);
      if (d < bestBD) { bestBD = d; bestB = j; }
    }
    if (bestB >= 0 || !preferBuildings) return bestB;
    // Siege with no building nearby falls back to units.
    for (let gy = cy - radius; gy <= cy + radius; gy++) {
      if (gy < 0 || gy >= S) continue;
      for (let gx = cx - radius; gx <= cx + radius; gx++) {
        if (gx < 0 || gx >= S) continue;
        for (let j = this.cellHead[gy * S + gx]; j !== -1; j = this.cellNext[j]) {
          if (!this.isEnemy(e.owner[a], e.owner[j]) || !this.canHit(a, j)) continue;
          const dx = e.x[j] - e.x[a], dy = e.y[j] - e.y[a];
          const d = dx * dx + dy * dy;
          if (d < bestUD || (d === bestUD && j < bestU)) { bestUD = d; bestU = j; }
        }
      }
    }
    return bestU;
  }

  private combatSystem(): void {
    const e = this.ents;
    for (let a = 0; a < e.count; a++) {
      if (!e.alive[a] || e.hidden[a]) continue;
      const def = ENTITY_DEFS[e.kind[a]];
      const atk = def.attack;
      if (!atk) continue;
      if (def.building && !e.built[a]) continue;
      if (this.assimilating.has(a)) continue;
      if (e.cooldown[a] > 0) e.cooldown[a]--;
      e.attacking[a] = 0;
      if (e.task[a] !== Task.None || e.carrier[a] >= 0 || e.landed[a] || e.returning[a]) continue;

      let t = e.attackTarget[a];
      if (t >= 0 && !this.validTarget(a, t)) {
        t = -1;
        e.attackTarget[a] = -1;
        if (e.order[a] === Order.Attack) {
          e.order[a] = Order.None;
          e.guardX[a] = e.x[a];
          e.guardY[a] = e.y[a];
          this.halt(a);
        }
        if (e.order[a] === Order.AttackMove) this.startMove([a], [{ x: e.amX[a], y: e.amY[a] }]);
      }
      const rangeFp = Math.round(atk.range * FP);
      // Acquire: buildings within range, idle units within sight (staggered), attack-move always.
      if (t < 0) {
        const idle = e.order[a] === Order.None && !e.moving[a];
        const am = e.order[a] === Order.AttackMove;
        if (def.building) t = (this.tick + a) % 3 === 0 ? this.acquire(a, Math.ceil(atk.range) + 1) : -1;
        else if (am || (idle && (this.tick + a) % 4 === 0)) t = this.acquire(a, def.sight);
        if (t >= 0) {
          e.attackTarget[a] = t;
          e.chaseTimer[a] = 0;
          if (idle) { e.guardX[a] = e.x[a]; e.guardY[a] = e.y[a]; }
        }
      }
      if (t < 0) continue;

      const gap = this.gap(a, t);
      if (def.building) {
        if (gap > rangeFp) { e.attackTarget[a] = -1; continue; }
      } else if (gap > rangeFp) {
        // Leash idle defenders so they do not chase across the map.
        if (e.order[a] === Order.None) {
          const gx = e.x[a] - e.guardX[a], gy = e.y[a] - e.guardY[a];
          if (gx * gx + gy * gy > LEASH * FP * LEASH * FP) {
            e.attackTarget[a] = -1;
            this.startMove([a], [{ x: e.guardX[a], y: e.guardY[a] }]);
            e.order[a] = Order.Move;
            continue;
          }
        }
        if (e.chaseTimer[a] === 0 || !e.moving[a]) {
          e.chaseTimer[a] = 8;
          const goal = ENTITY_DEFS[e.kind[t]].building ? this.nearestRectPoint(a, t) : { x: e.x[t], y: e.y[t] };
          this.startMove([a], [goal]);
        } else e.chaseTimer[a]--;
        continue;
      }
      // In range: stand and fight.
      if (e.moving[a]) {
        e.moving[a] = 0;
        this.paths.delete(a);
        this.releaseFlow(a);
      }
      e.attacking[a] = 1;
      if (e.cooldown[a] > 0) continue;
      e.cooldown[a] = Math.round(atk.cooldown * TICK_HZ);
      let dmg = counterDamage(def, ENTITY_DEFS[e.kind[t]]);
      if (e.kind[a] === EntityKind.City) dmg = Math.floor((dmg * cityGunPct(this.players[e.owner[a]].age, this.capitals[e.owner[a]] === a)) / 100);
      if (atk.projectile) {
        const dx = e.x[t] - e.x[a], dy = e.y[t] - e.y[a];
        const dist = isqrt(dx * dx + dy * dy);
        const ticks = Math.max(1, Math.round((dist * TICK_HZ) / (atk.projectile * FP)));
        this.projectiles.push({ attacker: a, attackerOwner: e.owner[a], target: t, damage: dmg, ticks, siege: def.armor === 'siege' });
        this.events.push({ t: 'shot', missile: atk.missile ?? 'arrow', owner: e.owner[a], x: e.x[a], y: e.y[a], target: t, ticks, src: a, kind: e.kind[a] });
      } else {
        this.damage(t, dmg, a, e.owner[a], def.armor === 'siege', true);
      }
    }
  }

  private nearestRectPoint(a: number, b: number): Waypoint {
    const e = this.ents;
    const [x0, y0, x1, y1] = this.footRectFp(b);
    const pad = Math.round(FP * 0.4) + e.radius[a];
    return {
      x: Math.min(Math.max(e.x[a], x0 - pad), x1 + pad),
      y: Math.min(Math.max(e.y[a], y0 - pad), y1 + pad),
    };
  }

  private projectileSystem(): void {
    if (!this.projectiles.length) return;
    const keep: Projectile[] = [];
    for (const p of this.projectiles) {
      if (--p.ticks > 0) { keep.push(p); continue; }
      const e = this.ents;
      if (e.alive[p.target] && this.isEnemy(p.attackerOwner, e.owner[p.target])) {
        this.damage(p.target, p.damage, p.attacker, p.attackerOwner, p.siege);
      }
    }
    this.projectiles = keep;
  }

  /** Apply damage; handles death, building destruction and city capture. */
  private damage(t: number, dmg: number, attacker: number, attackerOwner: number, siege: boolean, melee = false): void {
    const e = this.ents;
    e.hp[t] -= dmg;
    this.events.push({ t: 'hit', target: t, owner: e.owner[t], attackerOwner, x: e.x[t], y: e.y[t], melee });
    // Struck idle units fight back.
    if (attacker >= 0 && e.alive[attacker] && ENTITY_DEFS[e.kind[t]].attack && !ENTITY_DEFS[e.kind[t]].building &&
        e.order[t] === Order.None && e.attackTarget[t] < 0 && e.task[t] === Task.None && this.canHit(t, attacker)) {
      e.attackTarget[t] = attacker;
      e.guardX[t] = e.x[t];
      e.guardY[t] = e.y[t];
    }
    if (e.hp[t] > 0) return;
    if (e.kind[t] === EntityKind.City && (this.setup.elimination ?? 'cities') !== 'cities') {
      // Capitals (standing or lost) are captured, never razed.
      if (siege && (this.capitals.includes(t) || this.lostCapitalOf(t) >= 0)) { e.hp[t] = 1; return; }
    }
    if (e.kind[t] === EntityKind.City && !siege && this.assimilating.has(t) && this.capitalLost[attackerOwner]?.city !== t) { e.hp[t] = 1; return; }
    if (e.kind[t] === EntityKind.City && e.built[t] && !siege && attackerOwner >= 0) this.capture(t, attackerOwner);
    else this.kill(t, attackerOwner);
  }

  private capture(city: number, to: number): void {
    const e = this.ents;
    const from = e.owner[city];
    this.players[to].stats.citiesCaptured++;
    this.players[from].stats.buildingsLost++;
    const wasCapital = this.capitals[from] === city;
    if (wasCapital) this.capitals[from] = -1;
    e.owner[city] = to;
    const retaken = this.capitalLost[to]?.city === city;
    if (retaken) {
      // Your own capital back in time: it is your capital again, at once.
      this.capitals[to] = city;
      this.capitalLost[to] = null;
      e.hp[city] = Math.floor((this.maxHp(city) * CAPTURE_HP_PCT) / 100);
      this.assimilating.delete(city);
      this.events.push({ t: 'capitalRetaken', owner: to, city, x: e.x[city], y: e.y[city] });
    } else {
      e.hp[city] = Math.floor((this.maxHp(city) * CAPTURE_HP_PCT) / 100);
      this.assimilating.set(city, ASSIMILATE_TICKS);
    }
    e.hasRally[city] = 0;
    const q = this.trainQueues.get(city);
    if (q) this.trainQueues.delete(city);
    e.trainProgress[city] = 0;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i]) continue;
      if (e.target[i] === city && e.owner[i] !== to) this.clearTask(i);
      if (e.attackTarget[i] === city && !this.isEnemy(e.owner[i], to)) e.attackTarget[i] = -1;
    }
    this.recomputeTerritory();
    this.events.push({ t: 'capture', id: city, from, to, x: e.x[city], y: e.y[city] });
    if (wasCapital) {
      const rule = this.setup.elimination ?? 'cities';
      if (rule === 'sudden') this.fallNation(from, to);
      else if (rule === 'standard') {
        this.capitalLost[from] = { city, until: this.tick + CAPITAL_RETAKE_TICKS };
        this.events.push({ t: 'capitalLost', owner: from, by: to, city, ticks: CAPITAL_RETAKE_TICKS, x: e.x[city], y: e.y[city] });
      }
    }
  }

  /** A capital whose countdown is running (it may be retaken, and it cannot be razed). */
  private lostCapitalOf(city: number): number {
    for (let p = 0; p < this.capitalLost.length; p++) if (this.capitalLost[p]?.city === city) return p;
    return -1;
  }

  /**
   * A nation falls (its capital lost for good): its cities pass to `to`, assimilating; everything
   * else it had is gone.
   */
  private fallNation(p: number, to: number): void {
    const pl = this.players[p];
    if (pl.defeated) return;
    pl.defeated = true;
    this.capitalLost[p] = null;
    this.capitals[p] = -1;
    const e = this.ents;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.owner[i] !== p) continue;
      if (e.kind[i] === EntityKind.City && e.built[i] && to >= 0 && !this.players[to].defeated) {
        e.owner[i] = to;
        e.hp[i] = Math.min(e.hp[i], this.maxHp(i));
        e.hasRally[i] = 0;
        this.trainQueues.delete(i);
        e.trainProgress[i] = 0;
        this.assimilating.set(i, ASSIMILATE_TICKS);
        for (let j = 0; j < e.count; j++) if (e.alive[j] && e.attackTarget[j] === i && !this.isEnemy(e.owner[j], to)) e.attackTarget[j] = -1;
      } else this.kill(i, -1);
    }
    this.recomputeTerritory();
    this.events.push({ t: 'defeat', owner: p });
  }

  private kill(id: number, killer: number): void {
    const e = this.ents;
    const def = ENTITY_DEFS[e.kind[id]];
    const victim = this.players[e.owner[id]].stats;
    if (def.building) victim.buildingsLost++;
    else victim.unitsLost++;
    if (killer >= 0 && killer !== e.owner[id]) {
      if (def.building) this.players[killer].stats.buildingsRazed++;
      else this.players[killer].stats.kills++;
    }
    this.events.push({ t: 'death', id, kind: e.kind[id], owner: e.owner[id], x: e.x[id], y: e.y[id] });
    if (def.building) {
      (def.placement === 'onSeaOil' ? this.waterGrid : this.grid).stampBuilding(e.x[id], e.y[id], def.footprint, -1, e.kind[id] !== EntityKind.Farm);
      this.trainQueues.delete(id);
      this.campSpots.delete(id);
    }
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || i === id) continue;
      if (e.target[i] === id) this.clearTask(i);
      if (e.attackTarget[i] === id) e.attackTarget[i] = -1;
    }
    // A destroyed airbase takes the planes parked on it.
    if (e.kind[id] === EntityKind.Airbase) {
      for (let i = 0; i < e.count; i++) {
        if (e.alive[i] && e.landed[i] && e.owner[i] === e.owner[id]
          && Math.abs(e.x[i] - e.x[id]) <= 2 * FP && Math.abs(e.y[i] - e.y[id]) <= 2 * FP) this.kill(i, killer);
      }
    }
    this.paths.delete(id);
    this.releaseFlow(id);
    this.orders.delete(id);
    this.unloadAt.delete(id);
    const load = this.cargo.get(id);
    this.cargo.delete(id);
    if (e.hidden[id] && e.carrier[id] >= 0) {
      const l = this.cargo.get(e.carrier[id]);
      if (l) this.cargo.set(e.carrier[id], l.filter((u) => u !== id));
    }
    const owner = e.owner[id];
    if (owner >= 0 && this.capitals[owner] === id) this.capitals[owner] = -1;
    this.assimilating.delete(id);
    e.remove(id);
    this.cityNames.delete(id);
    this.nukes.delete(id);
    this.rockets.delete(id);
    if (load) for (const u of load) if (e.alive[u]) this.kill(u, killer);
    if (def.wonder) this.refreshMods(owner);
    if (def.border) this.recomputeTerritory();
  }

  /** Units inside enemy borders slowly lose health. */
  /**
   * Units in enemy land lose a little health every few seconds, unless they
   * stand completely still or are near one of their own supply wagons. Siege
   * takes half. Doubles with the land owner's Civic research (levels 2, 4, 6).
   */
  private attritionSystem(): void {
    const e = this.ents;
    // Supply wagons by owner, for the range check below.
    const wagons: number[] = [];
    for (let id = 0; id < e.count; id++) if (e.alive[id] && !e.hidden[id] && e.kind[id] === EntityKind.SupplyWagon) wagons.push(id);
    const r2 = SUPPLY_RANGE * FP * SUPPLY_RANGE * FP;
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.radius[id] === 0 || e.hidden[id] || ENTITY_DEFS[e.kind[id]].air) continue;
      const o = this.territory.ownerAt(Math.floor(e.x[id] / FP), Math.floor(e.y[id] / FP));
      if (!this.isEnemy(e.owner[id], o)) continue;
      // Standing completely still: no loss.
      if (!e.moving[id] && !e.attacking[id] && e.attackTarget[id] < 0 && e.task[id] === Task.None) continue;
      if (wagons.some((w) => e.owner[w] === e.owner[id] && (e.x[w] - e.x[id]) ** 2 + (e.y[w] - e.y[id]) ** 2 <= r2)) continue;
      const land = this.players[o], unit = this.players[e.owner[id]];
      // Integer percentages multiplied together, one floor at the end.
      const dealt = 100 + land.mods.attritionDealtPct + ATTRITION_AGE_PCT * Math.max(0, land.age - unit.age);
      const siege = ENTITY_DEFS[e.kind[id]].armor === 'siege' ? 50 : 100;
      const loss = Math.max(1, Math.floor((ATTRITION_HP[Math.min(3, land.levels.civic >> 1)] * dealt * unit.mods.attritionTakenPct * siege) / 1_000_000));
      e.hp[id] -= loss;
      this.events.push({ t: 'attrition', owner: e.owner[id], x: e.x[id], y: e.y[id] });
      if (e.hp[id] <= 0) this.kill(id, o);
    }
  }

  private updateVisibility(): void {
    const e = this.ents;
    this.vis.clear();
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.hidden[id]) continue;
      const def = ENTITY_DEFS[e.kind[id]];
      this.vis.reveal(e.owner[id], Math.floor(e.x[id] / FP), Math.floor(e.y[id] / FP), def.sight);
    }
    // Satellites (Space Program) see everything; so does everyone on a revealed map.
    const revealed = this.setup.mapVisibility === 'revealed';
    if (this.setup.mapVisibility === 'explored' && this.tick === 0) for (const ex of this.vis.explored) ex.fill(1);
    for (const p of this.players) {
      if (!p.mods.revealMap && !revealed) continue;
      this.vis.visible[p.id].fill(1);
      this.vis.explored[p.id].fill(1);
    }
    // Allies share vision.
    const P = this.players.length;
    for (let a = 0; a < P; a++) {
      for (let b = a + 1; b < P; b++) {
        if (this.players[a].setup.team !== this.players[b].setup.team) continue;
        const va = this.vis.visible[a], vb = this.vis.visible[b];
        const ea = this.vis.explored[a], eb = this.vis.explored[b];
        for (let i = 0; i < va.length; i++) {
          const v = va[i] | vb[i];
          va[i] = vb[i] = v;
          ea[i] = eb[i] = ea[i] | eb[i];
        }
      }
    }
  }

  /** FNV-1a over the full sim state. Used for determinism tests and desync checks. */
  hash(): number {
    let h = 0x811c9dc5;
    const mix = (v: number) => {
      h ^= v & 0xff; h = Math.imul(h, 0x01000193);
      h ^= (v >>> 8) & 0xff; h = Math.imul(h, 0x01000193);
      h ^= (v >>> 16) & 0xff; h = Math.imul(h, 0x01000193);
      h ^= (v >>> 24) & 0xff; h = Math.imul(h, 0x01000193);
    };
    mix(this.tick);
    mix(this.doomsday);
    for (const p of this.players) if (p.offers || p.sites || p.held || (this.setup.objective && this.setup.objective !== 'off')) {
      mix(p.id); mix(p.offers); mix(p.sites); mix(p.held); mix(this.setup.objective === 'wonders' ? 2 : this.setup.objective === 'dominion' ? 1 : 0);
    }
    for (const st of this.strikes) { mix(st.x); mix(st.y); mix(st.ticks); mix(st.spec.kind); }
    for (const [b, n] of this.nukes) { mix(b); mix(n); }
    for (const [b, n] of this.rockets) { mix(b); mix(n); }
    for (const p of this.players) { mix(p.nukesFired); mix(p.embargoUntil); }
    for (const c of this.capitals) mix(c);
    for (const c of this.capitalLost) { mix(c ? c.city : -1); mix(c ? c.until : -1); }
    for (const p of this.prices) mix(p);
    for (const [id, left] of this.assimilating) { mix(id); mix(left); }
    for (const p of this.projectiles) { mix(p.target); mix(p.ticks); mix(p.damage); }
    this.wild.mixInto(mix);
    for (const brain of this.brains) brain.mixSearch(mix);
    const e = this.ents;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i]) continue;
      mix(i); mix(e.kind[i]); mix(e.owner[i]); mix(e.x[i]); mix(e.y[i]); mix(e.hp[i]); mix(e.moving[i]);
      mix(e.tx[i]); mix(e.ty[i]);
      if (this.pace.has(i)) { mix(e.speed[i]); mix(this.pace.get(i)!); }
      const queued = this.orders.get(i);
      if (queued) {
        mix(queued.length);
        for (const goal of queued) { mix(goal.x); mix(goal.y); mix(goal.pace); }
      }
      mix(e.built[i]); mix(e.progress[i]); mix(e.task[i]); mix(e.target[i]); mix(e.slot[i]); mix(e.trainProgress[i]);
      mix(e.order[i]); mix(e.attackTarget[i]); mix(e.cooldown[i]); mix(e.hidden[i]); mix(e.carrier[i]); mix(e.fuel[i]); mix(e.landed[i]); mix(e.returning[i]);
    }
    for (const p of this.players) {
      mix(p.age);
      for (const t of p.techs) mix(t);
      for (const l of LIBRARY_LINES) mix(p.levels[l]);
      for (const r of RESOURCES) { mix(p.res[r]); mix(p.resAcc[r]); }
    }
    return h >>> 0;
  }
}
