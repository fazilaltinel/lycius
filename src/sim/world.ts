import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { ResourceBag, START_RESOURCES, StartResources } from '../data/resources';
import { MapSize, MapType } from '../data/terrain';
import { StampedCommand } from './commands';
import { FP, isqrt } from './fixed';
import { PassGrid } from './grid';
import { generateMap, MapData } from './mapgen';
import { FlowField, Pathfinder } from './pathfind';
import { Visibility } from './visibility';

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
  age: number;
}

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
    this.players = setup.players.map((p, id) => ({
      id,
      setup: p,
      res: { ...START_RESOURCES[setup.startResources] },
      age: 0,
    }));
    this.map.starts.forEach((s, pid) => {
      const cx = s.x * FP + FP / 2;
      const cy = s.y * FP + FP / 2;
      this.spawnAt(EntityKind.City, pid, cx, cy);
      const offsets: [number, number][] = [[-4, 3], [-2, 4], [0, 4.5], [2, 4], [4, 3]];
      offsets.forEach(([ox, oy]) => this.spawnAt(EntityKind.Citizen, pid, cx + ox * FP, cy + oy * FP));
      this.spawnAt(EntityKind.Scout, pid, cx + 5 * FP, cy - 2 * FP);
      for (let k = 0; k < (setup.devUnits ?? 0); k++) {
        this.spawnAt(EntityKind.Citizen, pid, cx + ((k % 8) - 4) * FP, cy + (6 + Math.floor(k / 8)) * FP);
      }
    });
    this.updateVisibility();
  }

  spawnAt(kind: EntityKind, owner: number, x: number, y: number): number {
    const def = ENTITY_DEFS[kind];
    if (!def.building && this.grid.blockedFp(x, y)) {
      const f = this.grid.nearestFree(Math.floor(x / FP), Math.floor(y / FP));
      if (f) { x = f[0] * FP + FP / 2; y = f[1] * FP + FP / 2; }
    }
    const id = this.ents.spawn(kind, owner, x, y);
    if (def.building) this.grid.stampBuilding(x, y, def.footprint, 1);
    return id;
  }

  /** Advance one tick. Commands must already be sorted deterministically. */
  step(cmds: StampedCommand[]): void {
    for (const c of cmds) this.apply(c);
    this.moveSystem();
    this.separationSystem();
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
        for (const id of cmd.ids.filter(owned)) this.halt(id);
        break;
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
    }
    for (const p of this.players) {
      mix(p.age);
      for (const v of Object.values(p.res)) mix(v);
    }
    return h >>> 0;
  }
}
