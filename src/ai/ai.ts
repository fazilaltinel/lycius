import { STRATEGIES } from '../data/strategies';
import { nationOf } from '../data/nations';
import { HUNTERS_PER_ANIMAL } from '../data/animals';
import { AIR_DEFENSES, airDefenseFor, canAfford, Cost, counterDamage, ENTITY_DEFS, EntityKind, lineAt, UnitLine, WONDERS } from '../data/entities';
import { DepositKind } from '../data/terrain';
import { TRADE_RESOURCES, TradeResource } from '../data/market';
import { LIBRARY_LINES, LibraryLine, lineTechId, MAX_LINE_LEVEL, TECH_BASE } from '../data/tech';
import { Command } from '../sim/commands';
import { FP, isqrt } from '../sim/fixed';
import { checkPlacement, snapBuilding } from '../sim/placement';
import { MISSILE_SHIELD, missileBlock, missileSpec } from '../data/missiles';
import type { Difficulty, World } from '../sim/world';

/**
 * Computer opponent. Runs inside the simulation on every client, so it must
 * be deterministic: integer math, entity ids in ascending order, no
 * Math.random. It only issues ordinary commands, exactly like a player.
 */

interface DifficultyProfile {
  /** Ticks between decisions. */
  think: number;
  /** Citizens wanted per age step. */
  citizensBase: number;
  citizensPerAge: number;
  /** Army size that launches an attack. */
  waveBase: number;
  wavePerAge: number;
  /** Earliest first attack, in seconds. */
  firstAttack: number;
  maxAge: number;
  /** React to the enemy's army composition. */
  counters: boolean;
  /** Ignores fog of war. */
  fullVision: boolean;
  /** Most soldiers kept at once (0: up to the population cap). */
  armyCap: number;
  /** Most soldiers sent in one attack in the first ten minutes, growing by as much every ten minutes after; the rest stay home (0: everyone). */
  waveCap: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyProfile> = {
  // Easy and Moderate keep a modest army and attack with part of it, so a player who is still
  // learning the controls is not overrun by everything a Deathmatch stockpile can buy.
  easy: { think: 30, citizensBase: 10, citizensPerAge: 3, waveBase: 10, wavePerAge: 3, firstAttack: 600, maxAge: 3, counters: false, fullVision: false, armyCap: 45, waveCap: 25 },
  moderate: { think: 15, citizensBase: 14, citizensPerAge: 4, waveBase: 12, wavePerAge: 4, firstAttack: 480, maxAge: 5, counters: false, fullVision: false, armyCap: 100, waveCap: 50 },
  hard: { think: 10, citizensBase: 22, citizensPerAge: 6, waveBase: 18, wavePerAge: 5, firstAttack: 420, maxAge: 7, counters: true, fullVision: false, armyCap: 0, waveCap: 0 },
  tough: { think: 8, citizensBase: 26, citizensPerAge: 7, waveBase: 20, wavePerAge: 6, firstAttack: 400, maxAge: 7, counters: true, fullVision: true, armyCap: 0, waveCap: 0 },
};

/** Share of citizens per resource (before gather caps). */
const GATHER_WEIGHT: Record<string, number> = { food: 40, timber: 26, metal: 16, knowledge: 10, wealth: 8, oil: 14 };
const GATHER_BUILDING: Record<string, EntityKind> = {
  food: EntityKind.Farm, timber: EntityKind.WoodCamp, metal: EntityKind.Mine,
  knowledge: EntityKind.Library, wealth: EntityKind.Market, oil: EntityKind.OilWell,
};

/** Non-economic buildings in the order the AI wants them, with the age each needs. */
const BUILD_ORDER: [EntityKind, number][] = [
  [EntityKind.Barracks, 0], [EntityKind.Library, 0], [EntityKind.Stable, 0], [EntityKind.Market, 0],
  [EntityKind.SiegeWorks, 1], [EntityKind.Barracks, 2], [EntityKind.Stable, 3], [EntityKind.Barracks, 4],
  [EntityKind.Factory, 5], [EntityKind.Airbase, 5], [EntityKind.Factory, 6], [EntityKind.Airbase, 6],
];

/** Army mix by line (percent), before counters. */
const BASE_MIX: Record<UnitLine, number> = { heavy: 38, ranged: 30, cavalry: 24, siege: 8, armor: 0, naval: 0, fighter: 0, bomber: 0, heli: 0, antiair: 0 };

type Mode = 'build-up' | 'attack' | 'defend' | 'load' | 'sail';

export class AiPlayer {
  private profile: DifficultyProfile;
  private mode: Mode = 'build-up';
  private target = -1;
  private targetX = 0;
  private targetY = 0;
  private lastOrder = 0;
  // Sending reinforcements must not restart the two-minute search.
  private searchSince = 0;

  private scouted = false;
  private waveStrength = 0;
  /** Units of the current attack when the wave is capped (null: the whole army). */
  private wave: Set<number> | null = null;
  /** Decisions start a little later per player so the four AIs do not all think on one tick. */
  private offset: number;
  /**
   * A colony under way, as in RoN: settlers (and a small escort) ship to unclaimed
   * land on another island and found a city there.
   */
  private colony: { x: number; y: number; settlers: number[]; escort: number[]; transport: number; stage: 'muster' | 'sail' | 'found'; since: number } | null = null;
  /** No room anywhere for a colony (checked again now and then). */
  private colonyBlockedUntil = 0;

  constructor(private w: World, readonly player: number, readonly difficulty: Difficulty) {
    const base = DIFFICULTY[difficulty];
    const style = STRATEGIES[nationOf(w.players[player].setup.nation).id];
    this.profile = difficulty === 'easy' ? base : {
      ...base, firstAttack: base.firstAttack + style.openingSeconds,
      citizensBase: base.citizensBase + style.workers,
    };
    this.offset = (player * 3) % this.profile.think;
  }

  /** Include the active search deadline and destination in lockstep checks. */
  mixSearch(mix: (n: number) => void) {
    if (this.mode !== 'attack' || this.target >= 0) return;
    mix(this.player);
    mix(this.searchSince);
    mix(this.targetX);
    mix(this.targetY);
  }

  tick(tick: number, issue: (cmd: Command) => void): void {
    if (this.w.players[this.player].defeated) return;
    if ((tick + this.offset) % this.profile.think !== 0) return;
    const v = this.view();
    if (!v.cities.length) return;
    const self = this.w.players[this.player];
    for (const other of this.w.players) {
      if (other.defeated || !(other.offers & (1 << self.id)) || (self.offers & (1 << other.id))) continue;
      if (other.setup.team === self.setup.team || this.mode === 'build-up') issue({ type: 'pact', target: other.id, offer: true });
    }
    this.scout(v, issue);
    this.economy(v, issue);
    this.construct(v, issue);
    this.colonize(v, tick, issue);
    this.research(v, issue);
    this.trainArmy(v, issue);
    this.command(v, tick, issue);
    // A retreat or boarding order must win over a last-second target change.
    if (this.profile.counters && (this.mode === 'attack' || this.mode === 'defend')) {
      this.engagements(v, issue);
    }
  }

  // ---------------------------------------------------------------- perception

  private view() {
    const w = this.w;
    const e = w.ents;
    const me = this.player;
    const v = {
      cities: [] as number[],
      buildings: [] as number[],
      citizens: [] as number[],
      army: [] as number[],
      scouts: [] as number[],
      fleet: [] as number[],
      transports: [] as number[],
      wagons: [] as number[],
      enemyUnits: [] as number[],
      enemyBuildings: [] as number[],
    };
    const vis = w.vis.visible[me];
    const exp = w.vis.explored[me];
    const S = w.map.size;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i]) continue;
      const def = ENTITY_DEFS[e.kind[i]];
      if (e.owner[i] === me) {
        if (def.building) {
          v.buildings.push(i);
          if (e.kind[i] === EntityKind.City && e.built[i]) v.cities.push(i);
        } else if (def.builder) v.citizens.push(i);
        else if (e.kind[i] === EntityKind.SupplyWagon) { if (!e.hidden[i]) v.wagons.push(i); }
        else if (def.capacity) v.transports.push(i);
        else if (def.naval) { if (def.attack) v.fleet.push(i); }
        else if (def.attack) v.army.push(i);
        else v.scouts.push(i);
      } else if (w.isEnemy(me, e.owner[i])) {
        const t = Math.floor(e.y[i] / FP) * S + Math.floor(e.x[i] / FP);
        // Units are seen only while visible; buildings are remembered once explored.
        if (def.building) { if (this.profile.fullVision || exp[t]) v.enemyBuildings.push(i); }
        else if (!e.hidden[i] && (this.profile.fullVision || vis[t])) v.enemyUnits.push(i);
      }
    }
    return v;
  }

  private get me() {
    return this.w.players[this.player];
  }

  private afford(cost: Cost): boolean {
    return canAfford(this.me.res, cost);
  }

  /** Resources held back for a new city or the next age while saving up (set each think by research()). */
  private reserve: Cost = {};
  private savingForCity = false;

  /** Affordable without touching what is being saved for the next age. */
  private affordSpare(cost: Cost): boolean {
    const res = this.me.res as unknown as Record<string, number>;
    const keep = this.reserve as Record<string, number | undefined>;
    return Object.entries(cost).every(([r, n]) => (res[r] ?? 0) - (keep[r] ?? 0) >= (n ?? 0));
  }

  private dist2(a: number, x: number, y: number): number {
    const dx = this.w.ents.x[a] - x, dy = this.w.ents.y[a] - y;
    return dx * dx + dy * dy;
  }

  // ---------------------------------------------------------------- scouting

  private scout(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    if (this.scouted || !v.scouts.length) return;
    this.scouted = true;
    // Ride past every rival start (players know roughly where opponents begin).
    const starts = this.w.map.starts.filter((_, p) => this.w.isEnemy(this.player, p));
    for (const s of starts) issue({ type: 'move', ids: [v.scouts[0]], x: s.x * FP, y: (s.y + 16) * FP, queue: true });
  }

  // ---------------------------------------------------------------- economy

  private economy(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    const me = this.me;
    const p = this.profile;

    // More citizens, up to a share of the population cap.
    const wantCitizens = Math.min(Math.floor((w.popCap(this.player) * 55) / 100), p.citizensBase + p.citizensPerAge * me.age + v.cities.length * 2);
    if (v.citizens.length < wantCitizens && w.population(this.player) < w.popCap(this.player)) {
      for (const c of v.cities) {
        const q = w.trainQueues.get(c);
        if ((!q || q.length < 2) && this.afford(ENTITY_DEFS[EntityKind.Citizen].cost)) {
          issue({ type: 'train', building: c, kind: EntityKind.Citizen, count: 1 });
        }
      }
    }

    this.trade(v, issue);

    // Who works where.
    const assigned: Record<string, number> = { food: 0, timber: 0, metal: 0, knowledge: 0, wealth: 0, oil: 0 };
    const byRes: Record<string, number[]> = { food: [], timber: [], metal: [], knowledge: [], wealth: [], oil: [] };
    // Reserve slots locally until the worker commands arrive next tick.
    const staffed = new Map<number, number>();
    const hunters = new Map<number, number>();
    const idle: number[] = [];
    for (const c of v.citizens) {
      if (e.task[c] === 2 /* Gather */ && e.target[c] >= 0) {
        const g = ENTITY_DEFS[e.kind[e.target[c]]].gather;
        if (g) {
          assigned[g.resource]++;
          byRes[g.resource].push(c);
          staffed.set(e.target[c], (staffed.get(e.target[c]) ?? 0) + 1);
        }
      } else if (e.task[c] === 3 /* Hunt */) {
        assigned.food++;
        byRes.food.push(c);
        hunters.set(e.target[c], (hunters.get(e.target[c]) ?? 0) + 1);
      } else if (e.task[c] === 0 && !e.moving[c]) idle.push(c);
    }
    const total = v.citizens.length;
    const useful = (r: string) => {
      const cap = (me.caps as Record<string, number>)[r];
      const rate = ENTITY_DEFS[GATHER_BUILDING[r]].gather!.rate;
      return Math.ceil(cap / rate) + 1;
    };
    const hasKind = (k: EntityKind) => v.buildings.some((b) => e.kind[b] === k && e.built[b]);
    // Late ages run on metal and oil.
    const lateBoost = (r: string) => (me.age >= 5 && (r === 'metal' || r === 'oil') ? 10 : 0);
    const base = (r: string) => (r === 'knowledge' && !hasKind(EntityKind.Library)) || (r === 'wealth' && !hasKind(EntityKind.Market)) || (r === 'oil' && me.age < 5) ? 0 : GATHER_WEIGHT[r] + lateBoost(r);
    // A resource piled up far beyond what is being saved, while another runs dry, takes no workers:
    // they move to the scarce one. (A town with 10,000 food and no timber cannot build farms,
    // camps or boats, and would otherwise sit stuck with its citizens idle.)
    const res = me.res as unknown as Record<string, number>;
    const keep = this.reserve as Record<string, number | undefined>;
    const scarce = Object.keys(GATHER_WEIGHT).some((r) => base(r) && res[r] < 200);
    const adapt = this.profile.counters;
    const resources = Object.keys(GATHER_WEIGHT);
    const weights: Record<string, number> = {};
    let wsum = 0;
    for (const r of resources) {
      const shortage = adapt && res[r] < Math.max(120, keep[r] ?? 0);
      const surplus = scarce && res[r] >= Math.max(3000, keep[r] ?? 0);
      weights[r] = surplus ? 0 : base(r) * (shortage ? 2 : 1);
      wsum += weights[r];
    }

    this.needGather = null;
    for (const c of idle) {
      const here = this.regionAt(e.x[c], e.y[c]);
      let bestR = '', bestGap = -Infinity, best = -1, animal = -1;
      for (const r of resources) {
        if (!weights[r] || assigned[r] >= useful(r)) continue;
        const gap = weights[r] * (total + 1) - assigned[r] * wsum;
        if (gap > bestGap) { bestGap = gap; bestR = r; }
      }
      if (!bestR) continue;
      if (bestR === 'food') animal = this.preyNear(v, hunters);
      if (animal >= 0) {
        issue({ type: 'hunt', ids: [c], animal });
        hunters.set(animal, (hunters.get(animal) ?? 0) + 1);
        assigned.food++;
        continue;
      }
      // If the ideal workplace is full, keep building towards it while the
      // citizen earns the next most useful resource on this same island.
      let gap = -Infinity, distance = Infinity, chosen = '';
      for (const b of v.buildings) {
        const g = ENTITY_DEFS[e.kind[b]].gather;
        if (!g || g.auto || !e.built[b]) continue;
        const r = g.resource;
        if (e.kind[b] !== GATHER_BUILDING[r] || (!adapt && r !== bestR)) continue;
        if (!weights[r] || assigned[r] >= useful(r) || (staffed.get(b) ?? 0) >= g.slots) continue;
        const score = weights[r] * (total + 1) - assigned[r] * wsum;
        const d = this.dist2(c, e.x[b], e.y[b]);
        if (score < gap || (score === gap && d >= distance) || this.regionAt(e.x[b], e.y[b]) !== here) continue;
        gap = score; distance = d; best = b; chosen = r;
      }
      if (chosen !== bestR && !this.needGather) this.needGather = bestR;
      if (best >= 0) {
        issue({ type: 'work', ids: [c], target: best });
        assigned[chosen]++;
        staffed.set(best, (staffed.get(best) ?? 0) + 1);
      }
    }
    // Workers beyond a gather cap are wasted: free a couple so they get reassigned next time.
    if (!idle.length) {
      let freed = false;
      for (const r of Object.keys(byRes)) {
        const extra = assigned[r] - useful(r);
        if (extra > 0) {
          issue({ type: 'stop', ids: byRes[r].slice(-Math.min(extra, 3)) });
          freed = true;
          break;
        }
      }
      // Rebalance: a resource far below its share (say every farmer was killed in a raid) takes
      // two workers from the one furthest above its share. Without this, a town with no food
      // workers and no food to train new citizens never recovers.
      if (!freed) {
        let need = '', needGap = 0, extra = '', extraGap = 0;
        for (const r of Object.keys(GATHER_WEIGHT)) {
          if (!weights[r] && !adapt) continue;
          const gap = weights[r] * total - assigned[r] * wsum;
          if (gap > needGap && assigned[r] < useful(r)) { needGap = gap; need = r; }
          if (-gap > extraGap && byRes[r].length) { extraGap = -gap; extra = r; }
        }
        if (need && extra && needGap >= 2 * wsum && extraGap >= wsum) issue({ type: 'stop', ids: byRes[extra].slice(-2) });
      }
    }
    // Any gather building short of workers while others idle? Also queue a new one if all are full.
    if (!this.needGather) {
      for (const r of me.age >= 5 ? ['food', 'timber', 'metal', 'oil'] : ['food', 'timber', 'metal']) {
        if (!weights[r]) continue;
        const kind = GATHER_BUILDING[r];
        const slotsFree = v.buildings.some((b) => e.kind[b] === kind && (!e.built[b] || w.freeSlot(b) >= 0));
        if (!slotsFree && assigned[r] < useful(r)) { this.needGather = r; break; }
      }
    }
  }

  /**
   * The market: buy what we are short of (what we are saving for, or the basics running dry)
   * and sell big surpluses for wealth. At most one purchase and one sale per think.
   */
  private trade(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    if (!v.buildings.some((b) => e.kind[b] === EntityKind.Market && e.built[b]) || w.embargoed(this.player)) return;
    const res = this.me.res as unknown as Record<string, number>;
    const keep = this.reserve as Record<string, number | undefined>;
    let need: TradeResource | null = null, worst = 0;
    let surplus: TradeResource | null = null, most = 0;
    const emergency = this.profile.counters && (res.food < 100 || res.timber < 80);
    const rebuild = emergency && res.wealth < 150;
    TRADE_RESOURCES.forEach((r, i) => {
      if (r === 'oil' && this.me.age < 5) return;
      const industrial = this.profile.counters && this.me.age >= 5;
      const buffer = industrial && r === 'metal' ? 650 : industrial && r === 'oil' ? 400 : 250;
      const want = Math.max(keep[r] ?? 0, buffer);
      const critical = emergency && ((r === 'food' && res.food < 100) || (r === 'timber' && res.timber < 80));
      const short = want - res[r] + (critical ? 1000 : 0);
      if (short > worst && res.wealth >= w.prices[i] + (critical ? 0 : 50)) { worst = short; need = r; }
      if (rebuild && r === 'food') return;
      const extra = res[r] - (rebuild ? Math.max(300, (keep[r] ?? 0) + 100) : Math.max(3000, (keep[r] ?? 0) + 1500));
      if (extra > most && w.prices[i] >= 60) { most = extra; surplus = r; }
    });
    if (need) issue({ type: 'trade', resource: need, buy: true, lots: 1 });
    if (surplus && surplus !== need) issue({ type: 'trade', resource: surplus, buy: false, lots: 1 });
  }

  /** A visible animal within reach of one of our cities that still has room for a hunter, or -1. */
  private preyNear(v: ReturnType<AiPlayer['view']>, pending: Map<number, number>): number {
    const w = this.w;
    const e = w.ents;
    let best = -1, bd = (16 * FP) ** 2;
    w.wild.animals.forEach((a, i) => {
      if (!a.alive || (pending.get(i) ?? 0) >= HUNTERS_PER_ANIMAL) return;
      if (!w.vis.isVisible(this.player, Math.floor(a.x / FP), Math.floor(a.y / FP))) return;
      for (const city of v.cities) {
        const dx = a.x - e.x[city], dy = a.y - e.y[city], d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = i; }
      }
    });
    return best;
  }

  private needGather: string | null = null;

  // ---------------------------------------------------------------- construction

  /** Under-construction buildings get builders; otherwise place what is needed. */
  private construct(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    const me = this.me;
    const building = v.buildings.filter((b) => !e.built[b]);
    // Keep 2–3 builders on each site.
    for (const b of building) {
      const builders = v.citizens.filter((c) => e.task[c] === 1 && e.target[c] === b).length;
      if (builders < 2) {
        // Only citizens who can walk there (a colony site across the water has its own settlers).
        const helpers = this.pickWorkers(this.onLandOf(v, e.x[b], e.y[b]), 2 - builders);
        if (helpers.length) issue({ type: 'work', ids: helpers, target: b });
      }
    }
    if (building.length >= 2) return;

    const place = (kind: EntityKind, near?: { x: number; y: number }, spare = true) => {
      const def = ENTITY_DEFS[kind];
      // Other buildings leave the savings for a city or the next age alone.
      const cost = w.itemCost(this.player, kind);
      if (!(spare && kind !== EntityKind.City ? this.affordSpare(cost) : this.afford(cost)) || (def.minAge ?? 0) > me.age) return false;
      const spot = this.findSpot(kind, v, near);
      if (!spot) return false;
      const ids = this.pickWorkers(this.onLandOf(v, spot[0], spot[1]), 3);
      if (!ids.length) return false;
      issue({ type: 'build', ids, kind, x: spot[0], y: spot[1] });
      return true;
    };

    // 0. Rivals across the water: a dock comes first.
    if (this.needsNavy(v) && !v.buildings.some((b) => e.kind[b] === EntityKind.Dock) && place(EntityKind.Dock)) return;
    // 1. Gather building we ran out of.
    if (this.needGather && place(GATHER_BUILDING[this.needGather], undefined, false)) return;
    // 1b. Short of metal with ore free in our land: another mine (up to two per city). Metal is
    // what every late army and missile needs, and nothing else turns into it.
    const mines = v.buildings.filter((b) => e.kind[b] === EntityKind.Mine).length;
    if (me.res.metal < 400 && me.rawRates.metal < me.caps.metal && mines < v.cities.length * 2 && place(EntityKind.Mine)) return;
    // On rich starts, establish production before spending every construction
    // cycle on new cities. Use existing age gates and leave opening gatherers first.
    if (this.profile.counters && me.age >= 5 && v.cities.length >= 2) {
      for (const kind of [EntityKind.Barracks, EntityKind.Library, EntityKind.Factory, EntityKind.Airbase]) {
        if (!v.buildings.some(b => e.kind[b] === kind) && place(kind)) return;
      }
    }
    // 2. Expand, as in RoN: a new city whenever the limit allows (on a small island, colonize instead).
    if (v.cities.length < me.cityLimit && (me.age >= 1 || w.tick > 3000) && !building.some((b) => e.kind[b] === EntityKind.City)) {
      const small = w.grid.regionSize(this.regionAt(e.x[v.cities[0]], e.y[v.cities[0]])) < 2500;
      if ((!small || this.colonyBlockedUntil > w.tick || !this.colonyTarget(v)) && place(EntityKind.City)) return;
    }
    // 2. Next item in the build order.
    const counts = new Map<number, number>();
    for (const b of v.buildings) counts.set(e.kind[b], (counts.get(e.kind[b]) ?? 0) + 1);
    const seen = new Map<number, number>();
    // Saving up but short of something: the first market comes first, as trading fills the gap.
    if (this.savingForCity && !counts.get(EntityKind.Market) && place(EntityKind.Market, undefined, false)) return;
    for (const [kind, age] of BUILD_ORDER) {
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      if (me.age < age) continue;
      if ((counts.get(kind) ?? 0) >= seen.get(kind)!) continue;
      if (place(kind)) return;
      break;
    }
    // 3. A wonder when rich (keeps a cushion for the army).
    const needArmy = this.profile.counters && me.age >= 5 && (v.army.length < this.waveSize() || me.res.metal < 1500);
    if (!needArmy && !building.some((b) => ENTITY_DEFS[e.kind[b]].wonder)) {
      const owned = v.buildings.filter((b) => ENTITY_DEFS[e.kind[b]].wonder).length;
      if (owned < (w.setup.objective === 'wonders' ? 2 : 1) + Math.floor(me.age / 2)) {
        for (const k of WONDERS) {
          const d = ENTITY_DEFS[k];
          if ((d.minAge ?? 0) > me.age || w.wonderTaken(k)) continue;
          const cushion: Cost = {};
          for (const [r, val] of Object.entries(d.cost)) (cushion as Record<string, number>)[r] = Math.round((val as number) * 1.6);
          if (this.afford(cushion) && place(k)) return;
          break;
        }
      }
    }
    // 4. Air defence once the enemy flies: two emplacements per city.
    const ad = airDefenseFor(me.age);
    if (ad !== null && v.enemyUnits.some((u) => ENTITY_DEFS[e.kind[u]].air)) {
      const have = v.buildings.filter((b) => AIR_DEFENSES.includes(e.kind[b])).length;
      if (have < v.cities.length * 2 && this.afford(w.itemCost(this.player, ad)) && place(ad)) return;
    }
    // 5. Nuclear deterrent (hard and tough only).
    if (this.profile.counters && me.age >= 6 && !v.buildings.some((b) => e.kind[b] === EntityKind.MissileSilo) && place(EntityKind.MissileSilo)) return;
  }

  /** Idle citizens first, then gatherers from the most crowded resource. */
  private pickWorkers(v: ReturnType<AiPlayer['view']>, n: number): number[] {
    const e = this.w.ents;
    const out = v.citizens.filter((c) => e.task[c] === 0 && !e.moving[c]).slice(0, n);
    if (out.length < n) {
      for (const c of v.citizens) {
        if (out.length >= n) break;
        if (e.task[c] === 2 && !out.includes(c) && e.kind[e.target[c]] === EntityKind.Farm) out.push(c);
      }
    }
    return out;
  }

  /** A legal spot for `kind`, searched outward from a city (or a hint). */
  private findSpot(kind: EntityKind, v: ReturnType<AiPlayer['view']>, near?: { x: number; y: number }): [number, number] | null {
    const w = this.w;
    const e = w.ents;
    if (kind === EntityKind.Mine || kind === EntityKind.OilWell) {
      // Closest free ore (or oil) in our territory.
      const want = kind === EntityKind.Mine ? DepositKind.Ore : DepositKind.Oil;
      let best: [number, number] | null = null, bd = Infinity;
      const c0 = v.cities[0];
      for (const d of w.map.deposits) {
        if (d.kind !== want || w.territory.ownerAt(d.x, d.y) !== this.player) continue;
        for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const [x, y] = snapBuilding(kind, (d.x + ox) * FP, (d.y + oy) * FP);
          if (!checkPlacement(w.placement, this.player, kind, x, y).ok) continue;
          const dd = this.dist2(c0, x, y);
          if (dd < bd) { bd = dd; best = [x, y]; }
        }
      }
      return best;
    }
    const origins = near ? [near] : v.cities.map((c) => ({ x: e.x[c], y: e.y[c] }));
    // Cities go toward the edge of our land; everything else hugs the center.
    const r0 = kind === EntityKind.City ? 11 : kind === EntityKind.Farm ? 3 : 5;
    const r1 = kind === EntityKind.City ? 26 : kind === EntityKind.Farm ? 8 : kind === EntityKind.Dock || ENTITY_DEFS[kind].wonder ? 16 : 12;
    for (let r = r0; r <= r1; r++) {
      for (const o of origins) {
        // Walk the ring in a fixed order (deterministic), stepping 2 tiles.
        for (let k = -r; k <= r; k += 2) {
          for (const [dx, dy] of [[k, -r], [r, k], [-k, r], [-r, -k]]) {
            const [x, y] = snapBuilding(kind, o.x + dx * FP, o.y + dy * FP);
            if (kind !== EntityKind.Farm && kind !== EntityKind.City && this.nearCityCenter(x, y, v)) continue;
            if (!checkPlacement(w.placement, this.player, kind, x, y).ok) continue;
            // On the same land as the city it grows from: builders walk there (docks stand on the shore).
            if (kind !== EntityKind.Dock && this.regionAt(x, y) !== this.regionAt(o.x, o.y)) continue;
            return [x, y];
          }
        }
      }
    }
    return null;
  }

  /** The view with only the citizens standing on the same land as (x, y). */
  private onLandOf(v: ReturnType<AiPlayer['view']>, x: number, y: number): ReturnType<AiPlayer['view']> {
    const e = this.w.ents;
    const r = this.regionAt(x, y);
    return { ...v, citizens: v.citizens.filter((c) => this.regionAt(e.x[c], e.y[c]) === r) };
  }

  // ---------------------------------------------------------------- colonies

  /**
   * Colonizing, as in RoN: when the home land has no room for another city, ship
   * settlers to the nearest unclaimed land on another island and found one there.
   */
  private colonize(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    const me = this.me;
    const col = this.colony;
    if (col) {
      const settlers = col.settlers.filter((u) => e.alive[u] && e.owner[u] === this.player);
      const transportOk = e.alive[col.transport] && e.owner[col.transport] === this.player && e.kind[col.transport] === EntityKind.Transport;
      if (!settlers.length || tick - col.since > 6000) { this.colony = null; return; }
      if (col.stage === 'muster') {
        if (!transportOk) { this.colony = null; return; }
        const aboard = [...settlers, ...col.escort].filter((u) => e.alive[u]);
        if (aboard.every((u) => e.hidden[u]) || tick - col.since > 900) {
          issue({ type: 'unload', transport: col.transport, x: col.x, y: col.y });
          col.stage = 'sail';
          col.since = tick;
        }
        return;
      }
      if (col.stage === 'sail') {
        if (transportOk && w.cargo.get(col.transport)?.length) {
          if (tick - col.since > 2000) this.colony = null; // stuck at sea: give up
          return;
        }
        const landed = settlers.filter((u) => !e.hidden[u]);
        if (!landed.length) { this.colony = null; return; }
        // Found the city where they landed (the spot, or the nearest legal one on that land).
        const spot = this.colonySpot(landed[0]) ?? [col.x, col.y];
        if (!this.afford(ENTITY_DEFS[EntityKind.City].cost)) return;
        issue({ type: 'build', ids: landed, kind: EntityKind.City, x: spot[0], y: spot[1] });
        const escort = col.escort.filter((u) => e.alive[u] && !e.hidden[u]);
        if (escort.length) issue({ type: 'attackMove', ids: escort, x: spot[0], y: spot[1] });
        col.stage = 'found';
        col.since = tick;
        return;
      }
      // Founding: done once the new city stands (or the settlers gave up).
      const site = v.buildings.find((b) => e.kind[b] === EntityKind.City && this.regionAt(e.x[b], e.y[b]) === this.regionAt(e.x[settlers[0]], e.y[settlers[0]]));
      if ((site !== undefined && e.built[site]) || (site === undefined && tick - col.since > 300)) {
        // Send the empty boat home for the next trip.
        if (transportOk) issue({ type: 'unload', transport: col.transport, x: e.x[v.cities[0]], y: e.y[v.cities[0]] });
        this.colony = null;
      }
      return;
    }

    // Start one? Room for a city, the means, and nowhere left at home.
    if (tick < this.colonyBlockedUntil) return;
    if (v.cities.length >= me.cityLimit || (me.age < 1 && w.tick <= 3000)) return;
    if (v.buildings.some((b) => e.kind[b] === EntityKind.City && !e.built[b])) return;
    if (!this.afford(ENTITY_DEFS[EntityKind.City].cost)) return;
    // Colonize when home is full, or (on a small island) for every city after the first:
    // the land across the water is what the map is about.
    const homeRegion = this.regionAt(e.x[v.cities[0]], e.y[v.cities[0]]);
    const smallHome = w.grid.regionSize(homeRegion) < 2500;
    if (this.findSpot(EntityKind.City, v) && !smallHome) return; // the usual expansion handles it
    const target = this.colonyTarget(v);
    if (!target) { this.colonyBlockedUntil = tick + 3000; return; }
    // A dock and a transport first.
    const dock = v.buildings.find((b) => e.kind[b] === EntityKind.Dock && e.built[b]);
    if (dock === undefined) {
      if (!v.buildings.some((b) => e.kind[b] === EntityKind.Dock) && this.afford(ENTITY_DEFS[EntityKind.Dock].cost)) {
        const spot = this.findSpot(EntityKind.Dock, v);
        const ids = spot ? this.pickWorkers(this.onLandOf(v, spot[0], spot[1]), 3) : [];
        if (spot && ids.length) issue({ type: 'build', ids, kind: EntityKind.Dock, x: spot[0], y: spot[1] });
      }
      return;
    }
    const boat = v.transports.find((t) => !e.moving[t] && !w.cargo.get(t)?.length && this.mode !== 'load' && this.mode !== 'sail');
    if (boat === undefined) {
      const q = w.trainQueues.get(dock);
      if (!q?.includes(EntityKind.Transport) && this.afford(ENTITY_DEFS[EntityKind.Transport].cost)) {
        issue({ type: 'train', building: dock, kind: EntityKind.Transport, count: 1 });
      }
      return;
    }
    // Two settlers and a small escort board at the dock.
    const home = this.onLandOf(v, e.x[dock], e.y[dock]);
    const settlers = this.pickWorkers(home, 2);
    if (settlers.length < 1) return;
    const escort = v.army.filter((u) => !ENTITY_DEFS[e.kind[u]].air && !e.hidden[u] && this.regionAt(e.x[u], e.y[u]) === this.regionAt(e.x[dock], e.y[dock])).slice(0, 3);
    issue({ type: 'unload', transport: boat, x: e.x[dock], y: e.y[dock] });
    issue({ type: 'board', ids: [...settlers, ...escort], transport: boat });
    this.colony = { x: target[0], y: target[1], settlers, escort, transport: boat, stage: 'muster', since: tick };
  }

  /** Nearest unclaimed spot on another land where a city may be founded. */
  private colonyTarget(v: ReturnType<AiPlayer['view']>): [number, number] | null {
    const w = this.w;
    const e = w.ents;
    const c0 = v.cities[0];
    const home = this.regionAt(e.x[c0], e.y[c0]);
    const S = w.map.size;
    let best: [number, number] | null = null, bd = Infinity;
    for (let ty = 4; ty < S - 4; ty += 3) {
      for (let tx = 4; tx < S - 4; tx += 3) {
        if (w.territory.ownerAt(tx, ty) !== -1) continue;
        const [x, y] = snapBuilding(EntityKind.City, tx * FP + FP / 2, ty * FP + FP / 2);
        const d = this.dist2(c0, x, y);
        if (d >= bd) continue;
        if (this.regionAt(x, y) === home) continue;
        if (!checkPlacement(w.placement, this.player, EntityKind.City, x, y).ok) continue;
        bd = d;
        best = [x, y];
      }
    }
    return best;
  }

  /** A legal city spot on the land a settler stands on, nearest to it. */
  private colonySpot(settler: number): [number, number] | null {
    const w = this.w;
    const e = w.ents;
    const sx = Math.floor(e.x[settler] / FP), sy = Math.floor(e.y[settler] / FP);
    const region = this.regionAt(e.x[settler], e.y[settler]);
    for (let r = 2; r <= 14; r++) {
      for (let k = -r; k <= r; k++) {
        for (const [dx, dy] of [[k, -r], [r, k], [-k, r], [-r, -k]]) {
          const [x, y] = snapBuilding(EntityKind.City, (sx + dx) * FP + FP / 2, (sy + dy) * FP + FP / 2);
          if (this.regionAt(x, y) !== region) continue;
          if (checkPlacement(w.placement, this.player, EntityKind.City, x, y).ok) return [x, y];
        }
      }
    }
    return null;
  }

  /** Keep the ring right around a city free for farms. */
  private nearCityCenter(x: number, y: number, v: ReturnType<AiPlayer['view']>): boolean {
    const e = this.w.ents;
    return v.cities.some((c) => {
      const dx = (e.x[c] - x) / FP, dy = (e.y[c] - y) / FP;
      return dx * dx + dy * dy < 5 * 5;
    });
  }

  // ---------------------------------------------------------------- research

  private research(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    const me = this.me;
    const lib = v.buildings.find((b) => e.kind[b] === EntityKind.Library && e.built[b]);
    const ageTech = TECH_BASE + me.age + 1;
    // Savings: a new city first (below the city limit, with land to settle), else the next age (below).
    const cityCost = w.itemCost(this.player, EntityKind.City);
    this.savingForCity = v.cities.length < me.cityLimit && (me.age >= 1 || w.tick > 3000) && !this.afford(cityCost)
      && !v.buildings.some((b) => e.kind[b] === EntityKind.City && !e.built[b]) && this.findSpot(EntityKind.City, v) !== null;
    this.reserve = this.savingForCity ? cityCost : {};
    const try_ = (b: number, tech: number) => {
      if (!w.canResearch(this.player, e.kind[b], tech)) return false;
      // Everything but the age advance itself leaves the savings for it alone.
      if (!(tech === ageTech ? this.afford(w.itemCost(this.player, tech)) : this.affordSpare(w.itemCost(this.player, tech)))) return false;
      issue({ type: 'train', building: b, kind: tech, count: 1 });
      return true;
    };
    if (lib !== undefined && !(w.trainQueues.get(lib)?.length)) {
      const capped = (['food', 'timber', 'metal'] as const).some((r) => me.rawRates[r] > me.caps[r]);
      const order: number[] = [];
      // The Missile Shield comes first once it is open (as the computer does in RoN).
      if (me.age >= 7) order.push(MISSILE_SHIELD);
      const next = (l: LibraryLine) => (me.levels[l] < MAX_LINE_LEVEL ? lineTechId(l, me.levels[l] + 1) : -1);
      // Room for the army comes before anything else.
      const crowded = w.population(this.player) >= w.popCap(this.player) - 10;
      if (crowded) order.push(next('military'));
      // Advance only with a standing army behind you (the first two ages are cheap).
      const armyReady = me.age < 2 || v.army.length >= Math.floor((this.waveSize() * 8) / 10);
      const wantAge = me.age < this.profile.maxAge && armyReady && w.canResearch(this.player, EntityKind.Library, ageTech);
      // Wanted but not yet affordable: save for it (soldiers and other research wait), unless a city is being saved for.
      if (!this.savingForCity && wantAge && !this.afford(w.itemCost(this.player, ageTech))) this.reserve = w.itemCost(this.player, ageTech);
      if (wantAge) order.push(ageTech);
      // At the city limit with land still to claim: Civic next (more cities, wider borders).
      const roomToGrow = v.cities.length >= me.cityLimit && me.age >= 1 && (this.findSpot(EntityKind.City, v) !== null || this.colonyTarget(v) !== null);
      if (roomToGrow) order.push(next('civic'));
      if (!crowded && me.levels.military < me.age) order.push(next('military'));
      if (capped) order.push(next('commerce'));
      if (v.cities.length >= me.cityLimit) order.push(next('civic'));
      // Otherwise the lowest line first.
      const lowest = [...LIBRARY_LINES].sort((a, b) => me.levels[a] - me.levels[b] || LIBRARY_LINES.indexOf(a) - LIBRARY_LINES.indexOf(b));
      for (const l of lowest) order.push(next(l));
      for (const t of order) if (t > 0 && try_(lib, t)) break;
    }
    // Unit upgrades at idle military buildings.
    for (const b of v.buildings) {
      const def = ENTITY_DEFS[e.kind[b]];
      // Queue the upgrade behind current training, once per building.
      if (!def.trains || !e.built[b] || e.kind[b] === EntityKind.City || w.trainQueues.get(b)?.some((k) => k >= 1000)) continue;
      for (const base of def.trains) {
        const line = lineAt(base, this.me.age);
        if (!line) continue;
        const cur = ENTITY_DEFS[me.tiers[line]];
        const nxt = Object.values(ENTITY_DEFS).find((d) => d.line === line && d.tier === (cur.tier ?? 0) + 1);
        if (nxt && try_(b, 3000 + nxt.kind)) break;
      }
    }
  }

  // ---------------------------------------------------------------- army

  private mix(v: ReturnType<AiPlayer['view']>): Record<UnitLine, number> {
    const m = { ...BASE_MIX };
    if (this.me.age < 1) m.siege = 0;
    // Armor takes over from horses in the Industrial age.
    if (this.me.age >= 5) { m.armor = 38; m.cavalry = 0; m.siege = 12; m.bomber = 5; }
    if (this.me.age >= 6) {
      m.heli = 9;
      if (this.profile.counters) {
        m.armor = 50;
        m.ranged = 38;
        m.heli = 15;
        m.antiair = 6;
      }
    }
    if (this.difficulty !== 'easy') {
      const style = STRATEGIES[nationOf(this.me.setup.nation).id];
      const line = this.me.age >= 5 ? style.modern : style.preference;
      if (m[line] > 0) m[line] += style.weight;
    }
    // Keep a small modern flak reserve, but only train interceptors after sighting aircraft.
    const e0 = this.w.ents;
    const air = v.enemyUnits.filter((u) => ENTITY_DEFS[e0.kind[u]].air && !e0.landed[u]).length;
    if (air >= (this.profile.counters ? 1 : 2) && this.me.age >= 5) { m.antiair += 14; m.fighter += 10; }
    if (!this.profile.counters) return m;
    const n = { infantry: 0, ranged: 0, cavalry: 0, armor: 0, siege: 0 };
    let t = 0;
    for (const u of v.enemyUnits) {
      const d = ENTITY_DEFS[e0.kind[u]];
      if (!d.attack || d.builder || d.air || d.naval) continue;
      const armor = d.armor;
      if (armor === 'infantry' || armor === 'ranged' || armor === 'cavalry' || armor === 'armor' || armor === 'siege') {
        n[armor]++;
        t++;
      }
    }
    if (t < 3) return m;
    if (n.cavalry * 100 > t * 35) m.heavy += 25;
    if ((n.ranged + n.siege) * 3 > t) {
      if (this.me.age >= 5) m.armor += 25;
      else m.cavalry += 25;
    }
    // The ranged line switches from infantry support to anti-armor in late ages.
    const bonus = ENTITY_DEFS[this.me.tiers.ranged].bonus;
    if (n.infantry * 100 > t * 40) {
      if ((bonus?.infantry ?? 150) >= 100) m.ranged += 20;
      else m.armor += 20;
    }
    if (n.armor * 4 >= t && this.me.age >= 5) {
      if ((bonus?.armor ?? 0) >= 200) m.ranged += 40;
      else m.armor += 20;
      if (this.me.age >= 6) m.heli += 26;
    }
    return m;
  }

  private trainArmy(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    if (w.population(this.player) >= w.popCap(this.player)) return;
    const mix = this.mix(v);
    // On a normal start, a constant stream of archers can consume every log
    // before the first library is affordable. Keep a small opening guard.
    const defend = this.profile.counters && v.army.length < this.waveSize() &&
      (this.mode === 'defend' || w.tick >= (this.profile.firstAttack - 90) * 10);
    const saveTimber = this.profile.counters && !defend && v.army.length >= 5 &&
      !v.buildings.some(b => e.kind[b] === EntityKind.Library);
    const have: Record<UnitLine, number> = { heavy: 0, ranged: 0, cavalry: 0, siege: 0, armor: 0, naval: 0, fighter: 0, bomber: 0, heli: 0, antiair: 0 };
    for (const u of v.army) { const l = ENTITY_DEFS[e.kind[u]].line; if (l) have[l]++; }
    let total = v.army.length + 1;
    if (this.profile.counters) {
      for (const b of v.buildings) {
        const q = w.trainQueues.get(b);
        if (!q) continue;
        for (const k of q) {
          const line = ENTITY_DEFS[k]?.line;
          if (line && line !== 'naval') { have[line]++; total++; }
        }
      }
    }
    const msum = Object.values(mix).reduce((a, b) => a + b, 0);
    const home = this.rallyPoint(v);
    for (const b of v.buildings) {
      const def = ENTITY_DEFS[e.kind[b]];
      if (!def.trains || !e.built[b] || e.kind[b] === EntityKind.City) continue;
      if (!e.hasRally[b]) issue({ type: 'rally', building: b, x: home.x, y: home.y });
      const q = w.trainQueues.get(b);
      if (q && q.length >= 2) continue;
      if (e.kind[b] === EntityKind.Dock) {
        // Transports to carry one wave, then warships to escort it.
        const wantT = this.needsNavy(v) ? Math.min(8, Math.ceil(this.waveSize() / 10) + 2) : 0;
        const queuedT = q ? q.filter((k) => k === EntityKind.Transport).length : 0;
        const ship = this.me.tiers.naval;
        // A few fishing boats work the home waters (they find fish by themselves).
        const boats = e.count ? [...Array(e.count).keys()].filter((i) => e.alive[i] && e.owner[i] === this.player && e.kind[i] === EntityKind.FishingBoat).length : 0;
        const queuedF = q ? q.filter((k) => k === EntityKind.FishingBoat).length : 0;
        const wantF = w.map.deposits.some((d) => d.kind === DepositKind.Fish || d.kind === DepositKind.Whale) ? 2 + v.cities.length : 0;
        if (boats + queuedF < wantF && this.affordSpare(ENTITY_DEFS[EntityKind.FishingBoat].cost)) {
          issue({ type: 'train', building: b, kind: EntityKind.FishingBoat, count: 1 });
        } else if (v.transports.length + queuedT < wantT && this.affordSpare(ENTITY_DEFS[EntityKind.Transport].cost)) {
          issue({ type: 'train', building: b, kind: EntityKind.Transport, count: 1 });
        } else if (v.fleet.length + (q ? q.filter((k) => ENTITY_DEFS[k]?.line === 'naval').length : 0) < this.fleetWanted(v) && this.afford(ENTITY_DEFS[ship].cost)) {
          issue({ type: 'train', building: b, kind: EntityKind.Galley, count: 1 });
        }
        continue;
      }
      // Supply wagons go with every attack: one, and another for each 30 soldiers (at most three).
      if (def.trains.includes(EntityKind.SupplyWagon) && (ENTITY_DEFS[EntityKind.SupplyWagon].minAge ?? 0) <= this.me.age) {
        const queuedW = q ? q.filter((k) => k === EntityKind.SupplyWagon).length : 0;
        if (v.wagons.length + queuedW < Math.min(3, 1 + Math.floor(v.army.length / 30)) && this.affordSpare(ENTITY_DEFS[EntityKind.SupplyWagon].cost)) {
          issue({ type: 'train', building: b, kind: EntityKind.SupplyWagon, count: 1 });
          continue;
        }
      }
      if (this.profile.armyCap && v.army.length >= this.profile.armyCap) continue;
      // The line this building makes that is furthest below its share.
      let best: EntityKind | null = null, bestGap = -Infinity;
      for (const base of def.trains) {
        const line = lineAt(base, this.me.age);
        if (!line) continue; // missiles and transports are handled elsewhere
        const kind = this.me.tiers[line];
        if ((ENTITY_DEFS[kind].minAge ?? 0) > this.me.age || !mix[line]) continue;
        if (saveTimber && ENTITY_DEFS[kind].cost.timber && this.me.res.timber < 250) continue;
        const cost = ENTITY_DEFS[kind].cost;
        if (this.profile.counters && !(defend ? this.afford(cost) : this.affordSpare(cost))) continue;
        const gap = mix[line] * total - have[line] * msum;
        // Specialist production must leave room for the troops that take cities.
        if (this.profile.counters && gap < -2 * msum && (line === 'siege' || line === 'antiair' || ENTITY_DEFS[kind].air)) continue;
        if (gap > bestGap) { bestGap = gap; best = base; }
      }
      if (best === null) continue;
      const line = lineAt(best, this.me.age)!;
      const kind = this.me.tiers[line];
      if (!this.profile.counters && !this.affordSpare(ENTITY_DEFS[kind].cost)) continue;
      issue({ type: 'train', building: b, kind: best, count: 2 });
      have[line] += 2;
    }
  }

  /** Muster point in front of the main city, toward the nearest rival start. */
  private rallyPoint(v: ReturnType<AiPlayer['view']>): { x: number; y: number } {
    const e = this.w.ents;
    const c = v.cities[0];
    const foe = this.w.map.starts.find((_, p) => this.w.isEnemy(this.player, p));
    let x = e.x[c], y = e.y[c];
    if (foe) {
      const dx = foe.x * FP - x, dy = foe.y * FP - y;
      const d = Math.max(1, isqrt(dx * dx + dy * dy));
      x += Math.trunc((dx * 7 * FP) / d);
      y += Math.trunc((dy * 7 * FP) / d);
    }
    const f = this.w.grid.nearestFree(Math.floor(x / FP), Math.floor(y / FP));
    return f ? { x: f[0] * FP + FP / 2, y: f[1] * FP + FP / 2 } : { x, y };
  }

  private waveSize(): number {
    // Grows with the age and a little with the empire, but never past ~40% of the population cap.
    const cities = this.citiesOwned();
    const byAge = this.profile.waveBase + this.profile.wavePerAge * this.me.age;
    const cap = this.profile.waveBase + 12 + 2 * Math.min(4, cities - 1);
    return Math.max(this.profile.waveBase, Math.min(byAge, cap, Math.floor((this.w.popCap(this.player) * 40) / 100)));
  }

  private citiesOwned(): number {
    const e = this.w.ents;
    let n = 0;
    for (let i = 0; i < e.count; i++) if (e.alive[i] && e.owner[i] === this.player && e.kind[i] === EntityKind.City && e.built[i]) n++;
    return Math.max(1, n);
  }

  /** Redirect units already fighting to visible counters in reach. Budget one
   * volley per target so a whole army doesn't waste its turn on a single unit. */
  private engagements(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    if (!v.enemyUnits.length) return;
    const e = this.w.ents;
    const committed = new Map<number, number>();
    const groups = new Map<number, number[]>();
    for (const u of v.army) {
      const def = ENTITY_DEFS[e.kind[u]];
      if (e.hidden[u] || def.air || e.attackTarget[u] < 0 || def.armor === 'siege' || e.moving[u]) continue;
      const reach = Math.round(def.attack!.range * FP) + e.radius[u];
      let best = -1, bestDamage = 0, bestScore = -Infinity;
      for (const t of v.enemyUnits) {
        const dx = e.x[u] - e.x[t], r = reach + e.radius[t];
        if (dx > r || dx < -r || this.dist2(u, e.x[t], e.y[t]) > r * r) continue;
        const foe = ENTITY_DEFS[e.kind[t]];
        if (!foe.attack || foe.builder || !this.w.canHit(u, t)) continue;
        const hp = e.hp[t] - (committed.get(t) ?? 0);
        if (hp <= 0) continue;
        const damage = counterDamage(def, foe);
        const score = Math.trunc(1024 * damage / Math.max(hp, damage)) + (t === e.attackTarget[u] ? 32 : 0);
        if (score > bestScore) { bestScore = score; best = t; bestDamage = damage; }
      }
      if (best < 0) continue;
      committed.set(best, (committed.get(best) ?? 0) + bestDamage);
      if (best === e.attackTarget[u]) continue;
      if (!groups.has(best)) groups.set(best, []);
      groups.get(best)!.push(u);
    }
    for (const [target, ids] of groups) issue({ type: 'attack', ids, target });
  }

  /** Fly separate missions so returning planes are never sent to rally or board a ship. */
  private airSupport(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void) {
    if ((tick + this.offset) % (4 * this.profile.think)) return;
    const e = this.w.ents;
    const assigned = new Map<number, number>();
    const attacking = this.mode === 'attack' || this.mode === 'sail' || this.mode === 'load';
    const bases = v.buildings.filter(b => e.built[b] && e.kind[b] === EntityKind.Airbase);
    for (const u of v.army) {
      const d = ENTITY_DEFS[e.kind[u]];
      if (!d.air || e.returning[u] || e.hidden[u] || e.attackTarget[u] >= 0) continue;
      if (!d.heli && (!bases.length || (e.landed[u] && e.fuel[u] < (d.fuel ?? 0) * 8))) continue;
      let target = -1, bestPriority = Infinity, bestDistance = Infinity;
      const consider = (t: number, priority: number) => {
        if (!this.w.canHit(u, t)) return;
        // Spread flights across visible targets once enough damage is committed.
        if ((assigned.get(t) ?? 0) >= e.hp[t]) priority += 3;
        const distance = this.dist2(u, e.x[t], e.y[t]);
        if (priority > bestPriority || (priority === bestPriority && distance >= bestDistance)) return;
        if (!d.heli) {
          let home = Infinity;
          for (const base of bases) home = Math.min(home, this.dist2(t, e.x[base], e.y[base]));
          if (isqrt(distance) + isqrt(home) > (e.fuel[u] - 45) * e.speed[u]) return;
        }
        bestPriority = priority; bestDistance = distance; target = t;
      };
      for (const t of v.enemyUnits) {
        const enemy = ENTITY_DEFS[e.kind[t]];
        if ((!enemy.attack && !enemy.capacity) || (!attacking && !this.homeSide(t, v))) continue;
        if (d.line === 'fighter' && enemy.air) consider(t, 0);
        if (d.heli && !enemy.air) consider(t, enemy.armor === 'armor' ? 0 : 1);
        if (d.line === 'bomber' && enemy.naval) consider(t, enemy.capacity ? 0 : 1);
      }
      if (attacking && d.line === 'bomber' && this.mode === 'attack' && this.target >= 0 &&
          v.enemyBuildings.includes(this.target)) consider(this.target, 1);
      if (attacking && this.invasion && d.line === 'bomber') {
        const beach = this.invasion;
        for (const b of v.enemyBuildings) {
          if (this.dist2(b, beach.x, beach.y) < (12 * FP) ** 2 && ENTITY_DEFS[e.kind[b]].attack) consider(b, 1);
        }
      }
      if (target >= 0) {
        issue({ type: 'attack', ids: [u], target });
        assigned.set(target, (assigned.get(target) ?? 0) + (d.attack?.damage ?? 0));
      } else if (d.heli && attacking && !e.moving[u]) {
        const front = this.invasion ?? { x: this.targetX, y: this.targetY };
        if (this.dist2(u, front.x, front.y) > (5 * FP) ** 2) issue({ type: 'attackMove', ids: [u], x: front.x, y: front.y });
      }
    }
  }

  /** Respond to actual incursions at each city. A lone scout cannot recall a whole expedition. */
  private defendCities(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void) {
    const w = this.w, e = w.ents;
    const threats = new Map<number, { city: number; group: number[] }>();
    for (const u of v.enemyUnits) {
      const d = ENTITY_DEFS[e.kind[u]];
      if (!d.attack || d.builder || d.naval || e.landed[u]) continue;
      if (w.territory.ownerAt(Math.floor(e.x[u] / FP), Math.floor(e.y[u] / FP)) !== this.player) continue;
      let city = -1, best = Infinity;
      for (const c of v.cities) {
        const dist = this.dist2(u, e.x[c], e.y[c]);
        if (dist < best) { best = dist; city = c; }
      }
      // A passing aircraft must not mask a ground incursion in the same city.
      const key = city * 2 + (d.air ? 1 : 0);
      if (!threats.has(key)) threats.set(key, { city, group: [] });
      threats.get(key)!.group.push(u);
    }
    if (!threats.size) return false;
    const used = new Set<number>();
    for (const { city, group } of threats.values()) {
      const dist = (u: number) => this.dist2(u, e.x[city], e.y[city]);
      const target = group.sort((a, b) => dist(a) - dist(b) || a - b)[0];
      const region = this.regionAt(e.x[city], e.y[city]);
      const local = v.army.filter(u => !used.has(u) && !e.hidden[u] && w.canHit(u, target) &&
        this.regionAt(e.x[u], e.y[u]) === region &&
        (this.mode !== 'attack' || dist(u) < (28 * FP) ** 2 || group.length >= 8));
      const squad = local.sort((a, b) => dist(a) - dist(b) || a - b).slice(0, 4 + group.length * 3);
      for (const u of squad) used.add(u);
      if (squad.length && (this.mode === 'build-up' || (tick + this.offset) % (5 * this.profile.think) === 0)) {
        issue({ type: 'attackMove', ids: squad, x: e.x[target], y: e.y[target] });
      }
    }
    if (!used.size) return false;
    // Keep pressure on the opponent while the reserve deals with smaller raids.
    if (this.mode === 'attack' && used.size * 2 < v.army.length) {
      v.army = v.army.filter(u => !used.has(u));
      return false;
    }
    this.mode = 'defend';
    return true;
  }

  private command(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    // No attacks yet: keep building up.
    if (w.peaceTicksLeft()) { this.mode = 'build-up'; return; }
    const all = v;
    if (this.profile.counters) {
      this.airSupport(v, tick, issue);
      v = { ...v, army: v.army.filter(u => !ENTITY_DEFS[e.kind[u]].air) };
    }
    this.supply(v, issue);
    // Our capital has fallen: everything goes into retaking it before the countdown ends.
    const lost = w.capitalLost[this.player];
    if (lost && e.alive[lost.city] && v.army.length && this.regionAt(e.x[lost.city], e.y[lost.city]) === this.regionAt(e.x[v.army[0]], e.y[v.army[0]])) {
      if (this.target !== lost.city || tick - this.lastOrder > 100) {
        this.mode = 'attack';
        this.wave = null;
        this.target = lost.city;
        this.targetX = e.x[lost.city];
        this.targetY = e.y[lost.city];
        this.waveStrength = v.army.length;
        const near = v.army.filter((u) => this.dist2(u, this.targetX, this.targetY) < 14 * 14 * FP * FP);
        const capturers = near.filter((u) => ENTITY_DEFS[e.kind[u]].armor !== 'siege' && ENTITY_DEFS[e.kind[u]].armor !== 'ranged');
        if (capturers.length) issue({ type: 'attack', ids: capturers, target: lost.city });
        issue({ type: 'attackMove', ids: v.army.filter((u) => !capturers.includes(u)), x: this.targetX, y: this.targetY });
        this.lastOrder = tick;
      }
      return;
    }
    this.nuclear(all, tick, issue);
    if (this.naval(v, tick, issue)) return;
    if (!v.army.length) { this.mode = 'build-up'; return; }

    // Defend: enemies inside our borders come first.
    if (this.profile.counters && this.defendCities(v, tick, issue)) return;
    const intruders = this.profile.counters ? [] : v.enemyUnits.filter((u) => w.territory.ownerAt(Math.floor(e.x[u] / FP), Math.floor(e.y[u] / FP)) === this.player);
    if (intruders.length) {
      let cx = 0, cy = 0;
      for (const u of intruders) { cx += e.x[u]; cy += e.y[u]; }
      cx = Math.trunc(cx / intruders.length); cy = Math.trunc(cy / intruders.length);
      // Only troops on the intruders' island can reach them (an army overseas keeps attacking).
      const here = this.regionAt(cx, cy);
      const reachable = v.army.filter((u) => !e.hidden[u] && this.regionAt(e.x[u], e.y[u]) === here);
      const defenders = this.mode === 'attack' && intruders.length < 4 ? reachable.filter((u) => this.homeSide(u, v)) : reachable;
      if (defenders.length && (this.mode !== 'defend' || tick - this.lastOrder > 50)) {
        issue({ type: 'attackMove', ids: defenders, x: cx, y: cy });
        this.lastOrder = tick;
      }
      if (this.mode !== 'attack') this.mode = 'defend';
      return;
    }
    if (this.mode === 'defend') this.mode = 'build-up';

    if (this.mode === 'build-up') {
      // Do not march into a larger force already in sight. A growing army
      // can regroup at home until it has reinforcements or the threat passes.
      const enemy = this.profile.counters ? v.enemyUnits.filter(u => {
        const d = ENTITY_DEFS[e.kind[u]];
        return d.attack && !d.naval && !d.air;
      }).length : 0;
      // An army that has stopped growing (say the land has run out of ore) goes with what it has.
      if (v.army.length > this.armyPeak) { this.armyPeak = v.army.length; this.armyPeakAt = tick; }
      const stalled = v.army.length * 3 >= this.waveSize() * 2 && tick - this.armyPeakAt > 1800;
      if (tick < this.profile.firstAttack * 10 || (v.army.length < this.waveSize() && !stalled)) return;
      if (!stalled && enemy * 4 > v.army.length * 5 && w.population(this.player) < w.popCap(this.player) - 5) return;
      // The Industrial advance refits cavalry in the field. Finish that research
      // before leaving home, while still responding to incursions above.
      if (this.profile.counters && this.me.age === 4 && v.buildings.some(b =>
        e.kind[b] === EntityKind.Library && w.trainQueues.get(b)?.[0] === TECH_BASE + 5)) return;
      if (!this.pickTarget(v)) {
        if (this.needsNavy(v)) this.launchInvasion(v, tick, issue);
        return;
      }
      // The wave: everyone, or (Easy, Moderate) the units nearest the target up to the cap.
      // The cap grows by its own size every ten minutes, so later waves can still break a defended city.
      let wave = v.army;
      const cap = this.profile.waveCap * (1 + Math.floor(tick / 6000));
      if (cap && wave.length > cap) {
        wave = [...wave].sort((a, b) => this.dist2(a, this.targetX, this.targetY) - this.dist2(b, this.targetX, this.targetY) || a - b).slice(0, cap);
        this.wave = new Set(wave);
      } else this.wave = null;
      this.mode = 'attack';
      this.armyPeak = 0;
      this.waveStrength = wave.length;
      issue({ type: 'attackMove', ids: wave, x: this.targetX, y: this.targetY });
      this.lastOrder = tick;
      return;
    }
    // Attacking with a capped wave: only its units take part; the rest hold at home.
    if (this.wave) {
      v = { ...v, army: v.army.filter((u) => this.wave!.has(u)) };
      if (!v.army.length) { this.mode = 'build-up'; this.wave = null; return; }
    }

    // Only the units on the target's island take part. Those on other islands cannot walk there:
    // once there are enough of them they ship out as the next wave (the troops ashore fight on meanwhile).
    const tRegion = this.regionAt(this.targetX, this.targetY);
    const homeRegion = this.regionAt(e.x[v.cities[0]], e.y[v.cities[0]] + 3 * FP);
    const elsewhere = v.army.filter((u) => !e.hidden[u] && this.regionAt(e.x[u], e.y[u]) !== tRegion).length;
    if (elsewhere) {
      if (elsewhere > this.armyPeak) { this.armyPeak = elsewhere; this.armyPeakAt = tick; }
      const ready = elsewhere >= this.waveSize() || (elsewhere * 3 >= this.waveSize() * 2 && tick - this.armyPeakAt > 1800);
      if (ready && this.launchInvasion(v, tick, issue)) return;
      v = { ...v, army: v.army.filter((u) => this.regionAt(e.x[u], e.y[u]) === tRegion) };
    }
    // A wave spent overseas (it cannot sail back): the few left fight on, and the next wave gets ready.
    if (tRegion !== homeRegion && v.army.length * 100 < this.waveStrength * 20) {
      if (v.army.length) issue({ type: 'attackMove', ids: v.army, x: this.targetX, y: this.targetY });
      this.mode = 'build-up';
      return;
    }
    // Pull the remains of a losing wave together before the next attempt.
    const regroup = this.profile.counters && v.army.length * 2 < this.waveStrength &&
      v.enemyUnits.filter(u => ENTITY_DEFS[e.kind[u]].attack && !ENTITY_DEFS[e.kind[u]].naval).length > v.army.length;
    if (tRegion === homeRegion && (regroup || v.army.length * 100 < this.waveStrength * 20)) {
      const home = this.rallyPoint(v);
      issue({ type: 'move', ids: v.army, x: home.x, y: home.y });
      this.mode = 'build-up';
      return;
    }
    const t = this.target;
    // A building target is done when it falls; a map point when the army gets there.
    const arrived = v.army.some((u) => this.dist2(u, this.targetX, this.targetY) < 10 * 10 * FP * FP);
    const timedOut = t < 0 && !arrived && tick - this.searchSince > 1200;
    const done = t < 0 ? arrived || timedOut : !e.alive[t] || !w.isEnemy(this.player, e.owner[t]);
    // Overseas, the next target is the one nearest the army ashore.
    let ashore: { x: number; y: number } | undefined;
    if (tRegion !== homeRegion && v.army.length) {
      let x = 0, y = 0;
      for (const u of v.army) { x += e.x[u]; y += e.y[u]; }
      ashore = { x: Math.trunc(x / v.army.length), y: Math.trunc(y / v.army.length) };
    }
    if (done && !this.pickTarget(v, tRegion, ashore, timedOut)) {
      this.mode = 'build-up';
      return;
    }
    // Re-issue now and then so stragglers and reinforcements join in.
    if (done || tick - this.lastOrder > (this.profile.counters ? 80 : 200)) {
      const near = v.army.filter((u) => this.dist2(u, this.targetX, this.targetY) < 14 * 14 * FP * FP);
      const city = this.target >= 0 && e.kind[this.target] === EntityKind.City;
      // At the city: infantry and cavalry go for the capture, the rest sweep the area.
      if (city && near.length) {
        const capturers = near.filter((u) => ENTITY_DEFS[e.kind[u]].armor !== 'siege' && ENTITY_DEFS[e.kind[u]].armor !== 'ranged');
        // Only soldiers stop a capture; citizens working nearby do not.
        const enemiesNear = v.enemyUnits.some((u) => !!ENTITY_DEFS[e.kind[u]].attack && !ENTITY_DEFS[e.kind[u]].builder && this.dist2(u, this.targetX, this.targetY) < 10 * 10 * FP * FP);
        if (capturers.length && !enemiesNear) issue({ type: 'attack', ids: capturers, target: this.target });
      }
      const reinforcements = v.army.filter(u => (!city || !near.includes(u)) &&
        (done || !this.profile.counters || e.attackTarget[u] < 0));
      if (reinforcements.length) issue({ type: 'attackMove', ids: reinforcements, x: this.targetX, y: this.targetY });
      this.lastOrder = tick;
    }
  }

  /** Largest army since the last attack, and when it was reached (to tell when it stops growing). */
  private armyPeak = 0;
  private armyPeakAt = 0;
  private lastLaunch = -1e9;
  private lastRocket = -1e9;

  /**
   * Missiles: keep a nuke and a few rockets in the silo. Rockets go at wonders
   * and cities in range; a nuke now and then at the enemy city with the most
   * troops around it, never into a Missile Shield and never the launch that
   * would end the world (the computer stops one short of Armageddon).
   */
  private nuclear(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void) {
    const w = this.w;
    const e = w.ents;
    if (!this.profile.counters) return;
    const shielded = (x: number, y: number) => {
      const o = w.territory.ownerAt(Math.floor(x / FP), Math.floor(y / FP));
      return o >= 0 && o !== this.player && w.players[o].techs.includes(MISSILE_SHIELD);
    };
    for (const silo of v.buildings) {
      if (e.kind[silo] !== EntityKind.MissileSilo || !e.built[silo]) continue;
      const nukes = w.nukes.get(silo) ?? 0, rockets = w.rockets.get(silo) ?? 0;
      const q = w.trainQueues.get(silo) ?? [];
      if (!q.length) {
        const blocked = (k: EntityKind.Rocket | EntityKind.Nuke) => missileBlock(k, this.me.levels.military, w.tick, w.setup.nukesAfter) !== null;
        if (!nukes && !blocked(EntityKind.Nuke) && this.afford(w.itemCost(this.player, EntityKind.Nuke))) issue({ type: 'train', building: silo, kind: EntityKind.Nuke, count: 1 });
        else if (rockets < 3 && !blocked(EntityKind.Rocket) && this.afford(w.itemCost(this.player, EntityKind.Rocket))) issue({ type: 'train', building: silo, kind: EntityKind.Rocket, count: 1 });
      }
      if (rockets && tick - this.lastRocket > 300) {
        const range = missileSpec(EntityKind.Rocket, this.me.age, this.me.levels.military).range * FP;
        const inRange = (b: number) => { const dx = e.x[b] - e.x[silo], dy = e.y[b] - e.y[silo]; return dx * dx + dy * dy <= range * range && !shielded(e.x[b], e.y[b]); };
        const pick = v.enemyBuildings.find((b) => ENTITY_DEFS[e.kind[b]].wonder && inRange(b))
          ?? v.enemyBuildings.find((b) => e.kind[b] === EntityKind.City && inRange(b));
        if (pick !== undefined) {
          issue({ type: 'launch', silo, x: e.x[pick], y: e.y[pick], missile: 'rocket' });
          this.lastRocket = tick;
        }
      }
      if (nukes && w.doomsday + 1 < w.doomsdayLimit() && tick - this.lastLaunch > 1800) {
        let best = -1, bestN = -1;
        const blast = (missileSpec(EntityKind.Nuke, this.me.age, this.me.levels.military).radius + 3) * FP;
        for (const c of v.enemyBuildings) {
          if (e.kind[c] !== EntityKind.City || shielded(e.x[c], e.y[c])) continue;
          // Never into our own troops.
          if (v.army.some((u) => Math.abs(e.x[u] - e.x[c]) < blast && Math.abs(e.y[u] - e.y[c]) < blast)) continue;
          let n = 0;
          for (const u of v.enemyUnits) if (Math.abs(e.x[u] - e.x[c]) < 7 * FP && Math.abs(e.y[u] - e.y[c]) < 7 * FP) n++;
          if (n > bestN) { bestN = n; best = c; }
        }
        if (best >= 0) {
          issue({ type: 'launch', silo, x: e.x[best], y: e.y[best], missile: 'nuke' });
          this.lastLaunch = tick;
        }
      }
    }
  }

  private navyNeeded: boolean | null = null;
  /** The amphibious wave under way: who boards, and where it lands. */
  private invasion: { x: number; y: number; units: number[]; ashore: number[]; started: number } | null = null;
  /**
   * The beach every wave lands on, kept until a wave is lost before it gets ashore (then another
   * one is chosen, away from the beaches that failed). Switching beaches mid-invasion scatters the army.
   */
  private beach: { x: number; y: number; region: number } | null = null;
  private failedBeaches: { x: number; y: number }[] = [];

  /** True when no rival can be reached over land (islands). */
  private needsNavy(v: ReturnType<AiPlayer['view']>): boolean {
    if (this.navyNeeded === null) {
      const e = this.w.ents;
      const c0 = v.cities[0];
      const home = this.regionAt(e.x[c0], e.y[c0] + 3 * FP);
      this.navyNeeded = !this.w.map.starts.some((s, p) => this.w.isEnemy(this.player, p) && this.regionAt(s.x * FP, s.y * FP) === home);
    }
    return this.navyNeeded;
  }

  /** Warships wanted: an escort that outnumbers the enemy ships we have seen (overseas rivals only). */
  private fleetWanted(v: ReturnType<AiPlayer['view']>): number {
    if ((ENTITY_DEFS[this.me.tiers.naval].minAge ?? 0) > this.me.age) return 0;
    if (!this.needsNavy(v)) return Math.min(4, Math.floor(v.army.length / 8));
    const e = this.w.ents;
    const seen = v.enemyUnits.filter((u) => ENTITY_DEFS[e.kind[u]].naval && ENTITY_DEFS[e.kind[u]].attack).length;
    return Math.min(12, Math.max(3, Math.ceil(this.waveSize() / 8), seen + 2));
  }

  /**
   * Where to land: a beach on the island of the nearest rival city, 14–48 tiles from it, outside
   * enemy borders if possible and as far as possible from the enemy buildings and troops we know of.
   * Boats inside the borders draw the whole defending army (and the shore guns) onto them before
   * the troops are ashore; landed outside, the army forms up first and fights on open ground.
   */
  private invasionPoint(v: ReturnType<AiPlayer['view']>, transport: number, home: number): { x: number; y: number; region: number } | null {
    const w = this.w;
    const e = w.ents;
    const S = w.map.size;
    const c0 = v.cities[0];
    // The target: the nearest known rival city overseas, else the nearest living rival start.
    let tx = -1, ty = -1, bd = Infinity;
    for (const b of v.enemyBuildings) {
      if (e.kind[b] !== EntityKind.City || this.regionAt(e.x[b], e.y[b]) === home) continue;
      const d = this.dist2(c0, e.x[b], e.y[b]);
      if (d < bd) { bd = d; tx = Math.floor(e.x[b] / FP); ty = Math.floor(e.y[b] / FP); }
    }
    if (tx < 0) {
      w.map.starts.forEach((s, p) => {
        if (!w.isEnemy(this.player, p) || w.players[p].defeated || this.regionAt(s.x * FP, s.y * FP) === home) return;
        const d = this.dist2(c0, s.x * FP, s.y * FP);
        if (d < bd) { bd = d; tx = s.x; ty = s.y; }
      });
    }
    if (tx < 0) return null;
    const region = this.regionAt(tx * FP + FP / 2, ty * FP + FP / 2);
    const sea = w.waterGrid.region(Math.floor(e.x[transport] / FP), Math.floor(e.y[transport] / FP));
    const hx = Math.floor(e.x[c0] / FP), hy = Math.floor(e.y[c0] / FP);
    const threats = v.enemyBuildings.map((b) => ({ x: Math.floor(e.x[b] / FP), y: Math.floor(e.y[b] / FP), n: ENTITY_DEFS[e.kind[b]].attack ? 4 : 1 }));
    for (const u of v.enemyUnits) if (ENTITY_DEFS[e.kind[u]].attack) threats.push({ x: Math.floor(e.x[u] / FP), y: Math.floor(e.y[u] / FP), n: 1 });
    let best: { x: number; y: number; region: number } | null = null, bestScore = Infinity;
    for (let y = Math.max(1, ty - 48); y <= Math.min(S - 2, ty + 48); y += 2) {
      for (let x = Math.max(1, tx - 48); x <= Math.min(S - 2, tx + 48); x += 2) {
        const d2 = (x - tx) * (x - tx) + (y - ty) * (y - ty);
        if (d2 < 14 * 14 || d2 > 48 * 48) continue;
        if (w.grid.blocked(x, y) || w.grid.region(x, y) !== region) continue;
        const shore = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !w.waterGrid.blocked(x + dx, y + dy) && w.waterGrid.region(x + dx, y + dy) === sea);
        if (!shore) continue;
        const owner = w.territory.ownerAt(x, y);
        let danger = owner >= 0 && w.isEnemy(this.player, owner) ? 3 : 0;
        for (const t of threats) if ((t.x - x) * (t.x - x) + (t.y - y) * (t.y - y) < 12 * 12) danger += t.n;
        for (const f of this.failedBeaches) if ((f.x - x) * (f.x - x) + (f.y - y) * (f.y - y) < 10 * 10) danger += 20;
        const fromHome = isqrt((x - hx) * (x - hx) + (y - hy) * (y - hy));
        const score = danger * 4000 + d2 + fromHome * 4;
        if (score < bestScore) { bestScore = score; best = { x: x * FP + FP / 2, y: y * FP + FP / 2, region }; }
      }
    }
    return best;
  }

  /** Amphibious waves: board, sail behind the warships, land, then fight on the far shore. */
  private naval(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void): boolean {
    const w = this.w;
    const e = w.ents;
    const mine = (t: number) => t !== this.colony?.transport;
    if (this.mode === 'load' && this.invasion) {
      const inv = this.invasion;
      const aboard = inv.units.filter((u) => e.alive[u] && e.hidden[u]).length;
      const alive = inv.units.filter((u) => e.alive[u]).length;
      if (!v.transports.length) { this.mode = 'build-up'; this.invasion = null; return true; }
      // A stranded tail should not keep a nearly full convoy waiting for 90 seconds.
      const ready = this.profile.counters && tick - inv.started >= 250 && aboard * 5 >= alive * 4;
      if (aboard >= alive || ready || tick - inv.started > 900) {
        for (const t of v.transports) if (w.cargo.get(t)?.length && mine(t)) issue({ type: 'unload', transport: t, x: inv.x, y: inv.y });
        if (this.profile.counters && v.fleet.length) issue({ type: 'attackMove', ids: v.fleet, x: inv.x, y: inv.y });
        this.mode = 'sail';
        this.lastOrder = tick;
      }
      return true;
    }
    if (this.mode === 'sail' && this.invasion) {
      const loaded = v.transports.some((t) => w.cargo.get(t)?.length && mine(t));
      if (loaded && tick - this.lastOrder < 1500) {
        // Troops come ashore walking to the beach; let them fight from the moment they land.
        const inv = this.invasion;
        const ashore = inv.units.filter((u) => e.alive[u] && !e.hidden[u] && !inv.ashore.includes(u) && this.regionAt(e.x[u], e.y[u]) === this.beach?.region);
        if (ashore.length) {
          issue({ type: 'attackMove', ids: ashore, x: inv.x, y: inv.y });
          inv.ashore.push(...ashore);
        }
        return true;
      }
      // Landed (or lost at sea): fight from where the army stands. Empty boats go home.
      const inv = this.invasion;
      for (const t of v.transports) if (!w.cargo.get(t)?.length && mine(t) && this.dist2(t, inv.x, inv.y) < 16 * 16 * FP * FP) {
        const home = this.rallyPoint(v);
        issue({ type: 'unload', transport: t, x: home.x, y: home.y });
      }
      const landed = inv.units.filter((u) => e.alive[u] && !e.hidden[u] && this.regionAt(e.x[u], e.y[u]) === this.beach?.region);
      this.invasion = null;
      if (!landed.length) {
        // Sunk before landing: try another beach next time.
        if (this.beach) this.failedBeaches = [...this.failedBeaches.slice(-3), { x: Math.floor(this.beach.x / FP), y: Math.floor(this.beach.y / FP) }];
        this.beach = null;
        this.mode = 'build-up';
        return true;
      }
      if (!this.pickTarget(v, this.beach!.region, this.beach!)) { this.beach = null; this.mode = 'build-up'; return true; }
      this.mode = 'attack';
      this.waveStrength = landed.length;
      this.wave = null;
      issue({ type: 'attackMove', ids: landed, x: this.targetX, y: this.targetY });
      this.lastOrder = tick;
      return true;
    }
    return false;
  }

  /**
   * Start an amphibious wave once there are boats for it and an escort. On higher
   * difficulties the escort waits for the transports to load before sailing.
   */
  private launchInvasion(v: ReturnType<AiPlayer['view']>, tick: number, issue: (c: Command) => void): boolean {
    const w = this.w;
    const e = w.ents;
    const idleT = v.transports.filter((t) => !e.moving[t] && !w.cargo.get(t)?.length && t !== this.colony?.transport);
    if (!idleT.length) return false;
    // Troops board on the island where most of them stand (with colonies that is not always the capital's).
    const count = new Map<number, number>();
    for (const u of v.army) if (!e.hidden[u]) { const r = this.regionAt(e.x[u], e.y[u]); count.set(r, (count.get(r) ?? 0) + 1); }
    let home = -1, most = 0;
    for (const [r, n] of [...count.entries()].sort((a, b) => a[0] - b[0])) if (n > most && r !== this.beach?.region) { most = n; home = r; }
    let units = v.army.filter((u) => !e.hidden[u] && this.regionAt(e.x[u], e.y[u]) === home);
    // Never sail with a handful: it would only feed the enemy and wear out the beach.
    if (units.length * 3 < this.waveSize()) return false;
    // Easy and Moderate send capped waves, as on land.
    const waveCap = this.profile.waveCap * (1 + Math.floor(tick / 6000));
    if (waveCap) units = units.slice(0, waveCap);
    // Wait for enough boats and warships, unless the army has outgrown them (or has no more room).
    const cap = ENTITY_DEFS[EntityKind.Transport].capacity!;
    const crowded = units.length * 2 >= this.waveSize() * 3 || w.population(this.player) >= w.popCap(this.player) - 5 || tick - this.armyPeakAt > 3000;
    if (!crowded && (idleT.length * cap < Math.min(units.length, this.waveSize()) || v.fleet.length < this.fleetWanted(v))) return false;
    // A beach on an island where no rival is left is no use any more.
    if (this.beach) {
      const r = this.beach.region;
      const rival = v.enemyBuildings.some((b) => this.regionAt(e.x[b], e.y[b]) === r)
        || w.map.starts.some((s, p) => w.isEnemy(this.player, p) && !w.players[p].defeated && this.regionAt(s.x * FP, s.y * FP) === r);
      if (!rival) this.beach = null;
    }
    this.beach ??= this.invasionPoint(v, idleT[0], home);
    if (!this.beach) return false;
    // A supply wagon rides along against attrition on the far shore.
    const wagon = v.wagons.find((g) => this.regionAt(e.x[g], e.y[g]) === home);
    units = units.slice(0, idleT.length * cap - (wagon !== undefined ? 1 : 0));
    if (wagon !== undefined) units.push(wagon);
    // Boarding brings each boat to the beach by its troops. (An "unload" order to get it there
    // would put ashore again everyone who stepped aboard on the way.)
    idleT.forEach((t, i) => {
      const chunk = units.slice(i * cap, (i + 1) * cap);
      if (chunk.length) issue({ type: 'board', ids: chunk, transport: t });
    });
    if (v.fleet.length) {
      const rally = this.profile.counters ? { x: e.x[idleT[0]], y: e.y[idleT[0]] } : this.beach;
      issue({ type: 'attackMove', ids: v.fleet, x: rally.x, y: rally.y });
    }
    this.invasion = { x: this.beach.x, y: this.beach.y, units, ashore: [], started: tick };
    this.armyPeak = 0;
    this.mode = 'load';
    this.lastOrder = tick;
    return true;
  }

  private homeSide(u: number, v: ReturnType<AiPlayer['view']>): boolean {
    const e = this.w.ents;
    return v.cities.some((c) => this.dist2(u, e.x[c], e.y[c]) < 25 * 25 * FP * FP);
  }

  /** Land region of a fixed-point point (targets on other islands need a navy). */
  private regionAt(x: number, y: number): number {
    return this.w.grid.regionNear(Math.floor(x / FP), Math.floor(y / FP), 5);
  }

  /**
   * Nearest reachable known enemy city, else any known enemy building, else a rival start.
   * Nearest to our main city, or overseas to `near` (the beach or the army ashore).
   */
  private pickTarget(v: ReturnType<AiPlayer['view']>, from?: number, near?: { x: number; y: number }, skipPrevious = false): boolean {
    const e = this.w.ents;
    const c0 = v.cities[0];
    const home = from ?? this.regionAt(e.x[c0], e.y[c0] + 3 * FP);
    const ox = near ? near.x : e.x[c0], oy = near ? near.y : e.y[c0];
    let best = -1, bd = Infinity;
    // A known enemy capital decides the game (unless every city must fall): it comes first.
    if ((this.w.setup.elimination ?? 'cities') !== 'cities') {
      for (const b of this.w.capitals) {
        if (b < 0 || !v.enemyBuildings.includes(b) || this.regionAt(e.x[b], e.y[b]) !== home) continue;
        const d = this.dist2(c0, e.x[b], e.y[b]);
        if (d < bd) { bd = d; best = b; }
      }
    }
    for (const pass of [true, false]) {
      if (best >= 0) break;
      for (const b of v.enemyBuildings) {
        if (pass && e.kind[b] !== EntityKind.City) continue;
        if (this.regionAt(e.x[b], e.y[b]) !== home) continue;
        const dx = e.x[b] - ox, dy = e.y[b] - oy;
        const d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = b; }
      }
      if (best >= 0) break;
    }
    if (best >= 0) {
      this.target = best;
      this.targetX = e.x[best];
      this.targetY = e.y[best];
      return true;
    }
    // Nothing known: a rival's start we have not seen yet, else the nearest unexplored land (search).
    const exp = this.w.vis.explored[this.player];
    const S = this.w.map.size;
    const previous = (x: number, y: number) => skipPrevious &&
      x === Math.floor(this.targetX / FP) && y === Math.floor(this.targetY / FP);
    const foes = this.w.map.starts
      .map((s, p) => ({ s, p }))
      .filter(({ p, s }) => !previous(s.x, s.y) && this.w.isEnemy(this.player, p) && !this.w.players[p].defeated && !exp[s.y * S + s.x] && this.regionAt(s.x * FP, s.y * FP) === home)
      .sort((a, b) => this.dist2(c0, a.s.x * FP, a.s.y * FP) - this.dist2(c0, b.s.x * FP, b.s.y * FP));
    let spot: { x: number; y: number } | null = foes.length ? foes[0].s : null;
    if (!spot) {
      // Search only where a living rival started on our own land; rivals overseas need a navy (see launchInvasion).
      const rivalHere = this.w.map.starts.some((s, p) => this.w.isEnemy(this.player, p) && !this.w.players[p].defeated && this.regionAt(s.x * FP, s.y * FP) === home);
      if (!rivalHere) return false;
      const from = v.army.length ? v.army[0] : c0;
      let bd2 = Infinity;
      for (let y = 4; y < S; y += 8) for (let x = 4; x < S; x += 8) {
        if (exp[y * S + x] || this.w.grid.blocked(x, y) || previous(x, y)) continue;
        if (this.regionAt(x * FP, y * FP) !== home) continue;
        const d = this.dist2(from, x * FP, y * FP);
        if (d < bd2) { bd2 = d; spot = { x, y }; }
      }
    }
    if (!spot) return false;
    this.searchSince = this.w.tick;
    this.target = -1;
    this.targetX = spot.x * FP + FP / 2;
    this.targetY = spot.y * FP + FP / 2;
    return true;
  }

  /** Supply wagons stay with the army (attrition) or wait at the muster point. */
  private supply(v: ReturnType<AiPlayer['view']>, issue: (c: Command) => void) {
    if (!v.wagons.length) return;
    const e = this.w.ents;
    let x: number, y: number;
    const field = v.army.filter((u) => !e.hidden[u] && (!this.wave || this.wave.has(u)));
    if (this.mode === 'attack' && field.length) {
      x = 0; y = 0;
      for (const u of field) { x += e.x[u]; y += e.y[u]; }
      x = Math.trunc(x / field.length); y = Math.trunc(y / field.length);
    } else ({ x, y } = this.rallyPoint(v));
    const far = v.wagons.filter((wg) => this.dist2(wg, x, y) > 4 * 4 * FP * FP);
    if (far.length) issue({ type: 'move', ids: far, x, y });
  }
}
