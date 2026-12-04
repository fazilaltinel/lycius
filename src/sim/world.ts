import { BASE_GATHER_CAP, canAfford, CITY_LIMIT_START, Cost, ENTITY_DEFS, EntityKind, FOREST_RANGE } from '../data/entities';
import { RESOURCES, ResourceBag, START_RESOURCES, StartResources } from '../data/resources';
import { MapSize, MapType } from '../data/terrain';
import { StampedCommand } from './commands';
import { FP, isqrt } from './fixed';
import { PassGrid } from './grid';
import { generateMap, MapData } from './mapgen';
import { FlowField, Pathfinder } from './pathfind';
import { Visibility } from './visibility';
import { checkPlacement, footprintRect, PlacementContext, snapBuilding } from './placement';
import { Territory } from './territory';

export const TICK_HZ = 10;
export const MAX_ENTITIES = 4096;
/** Groups at least this large share one flow field instead of running A* per unit. */
export const FLOW_GROUP_MIN = 8;
const VIS_EVERY = 3;

export interface PlayerSetup {
  nation: string;
  color: number;
  team: number;
  ai: boolean;
}

export interface GameSetup {
  seed: number;
  mapSize: MapSize;
  mapType: MapType;
  startResources: StartResources;
  players: PlayerSetup[];
  /** Dev/testing: extra citizens per player. */
  devUnits?: number;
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
  caps: Record<'food' | 'timber' | 'metal', number>;
  cityLimit: number;
  age: number;
}

export const enum Task {
  None = 0,
  Build = 1,
  Gather = 2,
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
    return id;
  }

  remove(id: number): void {
    this.alive[id] = 0;
    this.moving[id] = 0;
    this.free.push(id);
  }
}

interface Waypoint { x: number; y: number }

export class World {
  tick = 0;
  readonly map: MapData;
  readonly players: PlayerState[];
  readonly ents = new Entities();
  readonly grid: PassGrid;
  readonly vis: Visibility;
  private pathfinder: Pathfinder;
  private paths = new Map<number, number[]>();
  private flows = new Map<number, FlowField>();
  private orders = new Map<number, Waypoint[]>();
  readonly territory: Territory;
  /** Training queues of buildings (entity kinds). */
  readonly trainQueues = new Map<number, number[]>();
  /** Standing spots at the forest edge for each woodcutter's camp. */
  private campSpots = new Map<number, number[]>();
  readonly placement: PlacementContext;
  // spatial hash (1 tile cells) rebuilt every tick for separation
  private cellHead: Int32Array;
  private cellNext = new Int32Array(MAX_ENTITIES);

  constructor(readonly setup: GameSetup) {
    this.map = generateMap({
      seed: setup.seed,
      size: setup.mapSize,
      type: setup.mapType,
      players: setup.players.length,
    });
    this.grid = new PassGrid(this.map);
    this.pathfinder = new Pathfinder(this.grid);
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
      caps: { ...BASE_GATHER_CAP },
      cityLimit: CITY_LIMIT_START,
      age: 0,
    }));
    this.map.starts.forEach((s, pid) => {
      // Even footprint: anchor on a tile corner so the model centers on its footprint.
      const cx = s.x * FP;
      const cy = s.y * FP;
      this.spawnAt(EntityKind.City, pid, cx, cy);
      const offsets: [number, number][] = [[-4, 3], [-2, 4], [0, 4.5], [2, 4], [4, 3]];
      offsets.forEach(([ox, oy]) => this.spawnAt(EntityKind.Citizen, pid, cx + ox * FP, cy + oy * FP));
      this.spawnAt(EntityKind.Scout, pid, cx + 5 * FP, cy - 2 * FP);
      for (let k = 0; k < (setup.devUnits ?? 0); k++) {
        this.spawnAt(EntityKind.Citizen, pid, cx + ((k % 8) - 4) * FP, cy + (6 + Math.floor(k / 8)) * FP);
      }
    });
    this.recomputeTerritory();
    this.updateVisibility();
  }

  spawnAt(kind: EntityKind, owner: number, x: number, y: number, built = true): number {
    const def = ENTITY_DEFS[kind];
    if (!def.building && this.grid.blockedFp(x, y)) {
      const f = this.grid.nearestFree(Math.floor(x / FP), Math.floor(y / FP));
      if (f) { x = f[0] * FP + FP / 2; y = f[1] * FP + FP / 2; }
    }
    const id = this.ents.spawn(kind, owner, x, y);
    if (def.building) {
      const blocks = kind !== EntityKind.Farm;
      this.grid.stampBuilding(x, y, def.footprint, 1, blocks);
      if (!built) {
        this.ents.built[id] = 0;
        this.ents.hp[id] = Math.max(1, Math.floor(def.hp / 10));
      }
      if (blocks) this.evictUnits(id);
    }
    return id;
  }

  /** Move units out of a freshly placed blocking footprint. */
  private evictUnits(b: number) {
    const e = this.ents;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.radius[i] === 0 || !this.grid.blockedFp(e.x[i], e.y[i])) continue;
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
      if (!def.border) continue;
      cities.push({ id: i, owner: e.owner[i], tx: Math.floor(e.x[i] / FP), ty: Math.floor(e.y[i] / FP), radius: def.border });
    }
    this.territory.recompute(cities);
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

  /** Advance one tick. Commands must already be sorted deterministically. */
  step(cmds: StampedCommand[]): void {
    for (const c of cmds) this.apply(c);
    this.taskSystem();
    this.moveSystem();
    this.separationSystem();
    this.productionSystem();
    this.trainingSystem();
    this.tick++;
    if (this.tick % VIS_EVERY === 0) this.updateVisibility();
  }

  private apply(c: StampedCommand): void {
    const e = this.ents;
    const cmd = c.cmd;
    const owned = (id: number) =>
      Number.isInteger(id) && id >= 0 && id < e.count && e.alive[id] === 1 && e.owner[id] === c.player && !ENTITY_DEFS[e.kind[id]].building;
    switch (cmd.type) {
      case 'move': {
        const ids = [...new Set(cmd.ids.filter(owned))].sort((a, b) => a - b);
        if (!ids.length) return;
        const slots = this.formationSlots(ids, cmd.x, cmd.y);
        for (const id of ids) this.clearTask(id);
        if (cmd.queue) {
          ids.forEach((id, i) => {
            if (!e.moving[id]) this.startMove([id], [slots[i]]);
            else {
              const q = this.orders.get(id) ?? [];
              q.push(slots[i]);
              this.orders.set(id, q);
            }
          });
        } else {
          for (const id of ids) this.orders.delete(id);
          this.startMove(ids, slots);
        }
        break;
      }
      case 'stop':
        for (const id of cmd.ids.filter(owned)) { this.clearTask(id); this.halt(id); }
        break;
      case 'build': {
        const def = ENTITY_DEFS[cmd.kind];
        if (!def || !def.building || !def.placement) return;
        const ids = [...new Set(cmd.ids.filter(owned))].filter((id) => ENTITY_DEFS[e.kind[id]].builder).sort((a, b) => a - b);
        if (!ids.length) return;
        const [x, y] = snapBuilding(cmd.kind, cmd.x, cmd.y);
        if (!checkPlacement(this.placement, c.player, cmd.kind, x, y).ok) return;
        if (cmd.kind === EntityKind.City && this.cityCount(c.player) >= this.players[c.player].cityLimit) return;
        if (!this.pay(c.player, def.cost)) return;
        const b = this.spawnAt(cmd.kind, c.player, x, y, false);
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
      case 'train': {
        const b = cmd.building;
        if (!(b >= 0 && b < e.count && e.alive[b] && e.owner[b] === c.player && e.built[b])) return;
        const def = ENTITY_DEFS[e.kind[b]];
        if (!def.trains?.includes(cmd.kind)) return;
        const q = this.trainQueues.get(b) ?? [];
        const n = Math.max(1, Math.min(10, cmd.count | 0));
        for (let k = 0; k < n && q.length < 15; k++) {
          if (!this.pay(c.player, ENTITY_DEFS[cmd.kind].cost)) break;
          q.push(cmd.kind);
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
        this.refund(c.player, ENTITY_DEFS[k].cost);
        if (idx === 0) e.trainProgress[b] = 0;
        if (!q.length) this.trainQueues.delete(b);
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
  private formationSlots(ids: number[], x: number, y: number): Waypoint[] {
    const e = this.ents;
    const n = ids.length;
    const cols = Math.max(1, Math.ceil(isqrt(n * 100) / 10));
    const spacing = Math.round(FP * 0.9);
    const slots: Waypoint[] = [];
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const rowsTotal = Math.ceil(n / cols);
      let sx = x + (col * 2 - (cols - 1)) * (spacing >> 1);
      let sy = y + (row * 2 - (rowsTotal - 1)) * (spacing >> 1);
      if (this.grid.blockedFp(sx, sy)) {
        const f = this.grid.nearestFree(Math.floor(sx / FP), Math.floor(sy / FP));
        if (f) { sx = f[0] * FP + FP / 2; sy = f[1] * FP + FP / 2; }
      }
      slots.push({ x: sx, y: sy });
    }
    // Match: sort units by (y, x) and slots by (y, x).
    const order = ids.map((_, i) => i).sort((a, b) => e.y[ids[a]] - e.y[ids[b]] || e.x[ids[a]] - e.x[ids[b]] || a - b);
    const sortedSlots = slots.map((_, i) => i).sort((a, b) => slots[a].y - slots[b].y || slots[a].x - slots[b].x || a - b);
    const out: Waypoint[] = new Array(n);
    order.forEach((ui, k) => (out[ui] = slots[sortedSlots[k]]));
    return out;
  }

  private startMove(ids: number[], slots: Waypoint[]): void {
    const e = this.ents;
    let flow: FlowField | null = null;
    if (ids.length >= FLOW_GROUP_MIN) {
      // Group center target tile; shared field.
      let cx = 0, cy = 0;
      for (const s of slots) { cx += s.x; cy += s.y; }
      cx = Math.trunc(cx / slots.length);
      cy = Math.trunc(cy / slots.length);
      let gt: [number, number] | null = [Math.floor(cx / FP), Math.floor(cy / FP)];
      gt = this.grid.nearestFree(gt[0], gt[1]);
      if (gt) flow = new FlowField(this.grid, gt[0], gt[1]);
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
      if (flow) {
        flow.refs++;
        this.flows.set(id, flow);
        this.paths.delete(id);
      } else {
        this.paths.set(id, this.pathfinder.find(e.x[id], e.y[id], slots[i].x, slots[i].y));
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
      this.startMove([id], [next]);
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
      if (near && this.grid.lineFree(x, y, gx, gy)) {
        this.releaseFlow(id);
        this.paths.set(id, [gx, gy]);
        e.pathIdx[id] = 0;
        return [gx, gy];
      }
      const n = flow.next(Math.floor(x / FP), Math.floor(y / FP));
      if (n) return n;
      // At the field's goal tile (or cut off): finish with A*.
      this.releaseFlow(id);
      this.paths.set(id, this.pathfinder.find(x, y, gx, gy));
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
    const grid = this.grid;
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || !e.moving[id]) continue;
      const t = this.steerTarget(id);
      if (!t) {
        // Snap onto the final slot if it is free and close.
        const dx = e.tx[id] - e.x[id], dy = e.ty[id] - e.y[id];
        if (dx * dx + dy * dy <= e.speed[id] * e.speed[id]) { e.x[id] = e.tx[id]; e.y[id] = e.ty[id]; }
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
      if (!grid.blockedFp(nx, ny)) { e.x[id] = nx; e.y[id] = ny; }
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
          this.paths.set(id, this.pathfinder.find(e.x[id], e.y[id], e.tx[id], e.ty[id]));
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
    head.fill(-1);
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || e.radius[id] === 0) continue;
      const c = Math.floor(e.y[id] / FP) * S + Math.floor(e.x[id] / FP);
      if (c < 0 || c >= head.length) continue;
      this.cellNext[id] = head[c];
      head[c] = id;
    }
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i] || e.radius[i] === 0) continue;
      const cx = Math.floor(e.x[i] / FP);
      const cy = Math.floor(e.y[i] / FP);
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox, gy = cy + oy;
          if (gx < 0 || gy < 0 || gx >= S || gy >= S) continue;
          for (let j = head[gy * S + gx]; j !== -1; j = this.cellNext[j]) {
            if (j <= i) continue;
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
            if (!this.grid.blockedFp(e.x[i] - pxI, e.y[i] - pyI)) { e.x[i] -= pxI; e.y[i] -= pyI; }
            if (!this.grid.blockedFp(e.x[j] + pxJ, e.y[j] + pyJ)) { e.x[j] += pxJ; e.y[j] += pyJ; }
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
  private freeSlot(b: number, except = -1): number {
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
    if (!e.built[b]) {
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

  private footRectFp(b: number): [number, number, number, number] {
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
      const b = e.target[id];
      if (b < 0 || !e.alive[b] || e.owner[b] !== e.owner[id]) { this.clearTask(id); continue; }
      if (e.task[id] === Task.Build && e.built[b]) {
        this.clearTask(id);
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

  private productionSystem(): void {
    const e = this.ents;
    const P = this.players.length;
    for (let i = 0; i < e.count; i++) e.workers[i] = 0;
    const completed: number[] = [];
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id] || !e.working[id]) continue;
      const b = e.target[id];
      if (e.task[id] === Task.Gather) e.workers[b]++;
      else if (e.task[id] === Task.Build && !e.built[b]) {
        const def = ENTITY_DEFS[e.kind[b]];
        const need = def.time * TICK_HZ;
        e.progress[b]++;
        const hp = Math.floor(def.hp / 10) + Math.floor(((def.hp - Math.floor(def.hp / 10)) * Math.min(need, e.progress[b])) / need);
        if (hp > e.hp[b]) e.hp[b] = hp;
        if (e.progress[b] >= need && !completed.includes(b)) completed.push(b);
      }
    }
    for (const b of completed) this.completeBuilding(b);

    // Gathering with per-player caps.
    for (let p = 0; p < P; p++) {
      const pl = this.players[p];
      for (const r of RESOURCES) pl.rawRates[r] = 0;
    }
    for (let b = 0; b < e.count; b++) {
      if (!e.alive[b] || !e.built[b] || !e.workers[b]) continue;
      const g = ENTITY_DEFS[e.kind[b]].gather;
      if (!g) continue;
      this.players[e.owner[b]].rawRates[g.resource] += Math.min(e.workers[b], g.slots) * g.rate;
    }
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

  private completeBuilding(b: number) {
    const e = this.ents;
    const def = ENTITY_DEFS[e.kind[b]];
    e.built[b] = 1;
    e.hp[b] = def.hp;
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
      if (++e.trainProgress[b] < ENTITY_DEFS[kind].time * TICK_HZ) continue;
      e.trainProgress[b] = 0;
      q.shift();
      if (!q.length) this.trainQueues.delete(b);
      // Exit on the side facing the rally point (south by default).
      const [x0, y0, x1, y1] = this.footRectFp(b);
      let ex = (x0 + x1) >> 1, ey = y1 + (FP >> 1);
      if (e.hasRally[b]) {
        ex = Math.min(Math.max(e.rallyX[b], x0 - (FP >> 1)), x1 + (FP >> 1));
        ey = Math.min(Math.max(e.rallyY[b], y0 - (FP >> 1)), y1 + (FP >> 1));
      }
      const u = this.spawnAt(kind, e.owner[b], ex, ey);
      if (e.hasRally[b]) {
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

  private updateVisibility(): void {
    const e = this.ents;
    this.vis.clear();
    for (let id = 0; id < e.count; id++) {
      if (!e.alive[id]) continue;
      const def = ENTITY_DEFS[e.kind[id]];
      this.vis.reveal(e.owner[id], Math.floor(e.x[id] / FP), Math.floor(e.y[id] / FP), def.sight);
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
    const e = this.ents;
    for (let i = 0; i < e.count; i++) {
      if (!e.alive[i]) continue;
      mix(i); mix(e.kind[i]); mix(e.owner[i]); mix(e.x[i]); mix(e.y[i]); mix(e.hp[i]); mix(e.moving[i]);
      mix(e.tx[i]); mix(e.ty[i]);
      mix(e.built[i]); mix(e.progress[i]); mix(e.task[i]); mix(e.target[i]); mix(e.slot[i]); mix(e.trainProgress[i]);
    }
    for (const p of this.players) {
      mix(p.age);
      for (const r of RESOURCES) { mix(p.res[r]); mix(p.resAcc[r]); }
    }
    return h >>> 0;
  }
}
