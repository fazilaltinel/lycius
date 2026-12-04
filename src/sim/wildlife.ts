import { AnimalKind, ANIMALS } from '../data/animals';
import { Terrain } from '../data/terrain';
import { FP, isqrt } from './fixed';
import { PassGrid } from './grid';
import { MapData } from './mapgen';
import { Rng } from './rng';

/** Food is stored in these sub-units (rate per minute × ticks per minute). */
export const FOOD_SCALE = 600;
const TICK_HZ = 10;
/** How far an animal strays from its herd's home (tiles). */
const ROAM = 3;

export interface Animal {
  kind: AnimalKind;
  alive: boolean;
  x: number; y: number;
  /** Herd home. */
  hx: number; hy: number;
  /** Wander target. */
  tx: number; ty: number;
  /** Ticks to stand still before the next stroll. */
  wait: number;
  /** Food left × FOOD_SCALE. */
  food: number;
  /** Hunters working it this tick (set by the world). */
  hunters: number;
}

/**
 * Neutral wildlife. Animals live outside the entity store (they have no
 * owner, can't fight and aren't hit by attrition), so the rest of the sim
 * never sees them. Deterministic: its own RNG seeded from the map seed.
 */
export class Wildlife {
  animals: Animal[] = [];
  private rng: Rng;

  constructor(private map: MapData, private grid: PassGrid, seed: number) {
    this.rng = new Rng((seed ^ 0x5eed_a11) >>> 0);
    this.spawn();
  }

  private spawn() {
    const S = this.map.size;
    const herds = Math.max(3, Math.round((S * S) / 4200));
    const homes: [number, number][] = [];
    for (let tries = 0; tries < 600 && homes.length < herds; tries++) {
      const tx = 4 + this.rng.int(S - 8), ty = 4 + this.rng.int(S - 8);
      const t = this.map.terrain[ty * S + tx];
      if (t !== Terrain.Grass && t !== Terrain.Steppe && t !== Terrain.Hill) continue;
      if (this.map.forest[ty * S + tx] || this.grid.blocked(tx, ty)) continue;
      // Only where some player can walk to it.
      const reg = this.grid.region(tx, ty);
      if (reg < 0 || !this.map.starts.some((s) => this.grid.regionNear(s.x, s.y) === reg)) continue;
      // Away from every start (they're found by scouting, not handed out) and from other herds.
      if (this.map.starts.some((s) => (s.x - tx) ** 2 + (s.y - ty) ** 2 < 18 * 18)) continue;
      if (homes.some(([x, y]) => (x - tx) ** 2 + (y - ty) ** 2 < 16 * 16)) continue;
      homes.push([tx, ty]);
      const kinds = t === Terrain.Steppe ? [AnimalKind.Zebra, AnimalKind.Horse]
        : t === Terrain.Hill ? [AnimalKind.Llama, AnimalKind.Sheep]
          : [AnimalKind.Boar, AnimalKind.Aurochs, AnimalKind.Horse];
      const kind = kinds[this.rng.int(kinds.length)];
      const n = 2 + this.rng.int(3);
      for (let k = 0; k < n; k++) {
        const ox = this.rng.range(-1, 1), oy = this.rng.range(-1, 1);
        const ax = tx + ox, ay = ty + oy;
        if (this.grid.blocked(ax, ay)) continue;
        const x = ax * FP + FP / 2, y = ay * FP + FP / 2;
        this.animals.push({
          kind, alive: true, x, y, hx: tx * FP + FP / 2, hy: ty * FP + FP / 2, tx: x, ty: y,
          wait: this.rng.int(60), food: ANIMALS[kind].food * FOOD_SCALE, hunters: 0,
        });
      }
    }
  }

  step() {
    for (const a of this.animals) {
      if (!a.alive) continue;
      if (a.hunters > 0) { a.tx = a.x; a.ty = a.y; continue; } // brought down: stays put
      if (a.wait > 0) { a.wait--; continue; }
      const dx = a.tx - a.x, dy = a.ty - a.y;
      const step = Math.round((ANIMALS[a.kind].speed * FP) / TICK_HZ);
      const d2 = dx * dx + dy * dy;
      if (d2 <= step * step) {
        a.x = a.tx; a.y = a.ty;
        // Graze, then pick a new spot near home.
        a.wait = 30 + this.rng.int(90);
        const nx = a.hx + this.rng.range(-ROAM * FP, ROAM * FP), ny = a.hy + this.rng.range(-ROAM * FP, ROAM * FP);
        if (!this.grid.blockedFp(nx, ny)) { a.tx = nx; a.ty = ny; }
        continue;
      }
      const d = Math.max(1, isqrt(d2));
      const nx = a.x + Math.trunc((dx * step) / d), ny = a.y + Math.trunc((dy * step) / d);
      if (this.grid.blockedFp(nx, ny)) { a.tx = a.x; a.ty = a.y; continue; }
      a.x = nx; a.y = ny;
    }
  }

  /** Nearest live animal to (x, y) within `range` fixed-point units, or -1. */
  nearest(x: number, y: number, range: number, except = -1): number {
    let best = -1, bd = range * range;
    this.animals.forEach((a, i) => {
      if (!a.alive || i === except) return;
      const dx = a.x - x, dy = a.y - y, d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    });
    return best;
  }

  mixInto(mix: (v: number) => void) {
    for (const a of this.animals) { mix(a.alive ? 1 : 0); mix(a.x); mix(a.y); mix(a.food); mix(a.wait); }
    for (const v of this.rng.getState()) mix(v);
  }

  /** Render snapshot: [index, kind, x, y, food‰, hunters] per live animal. */
  pack(): Int32Array {
    const live = this.animals.filter((a) => a.alive).length;
    const out = new Int32Array(live * 6);
    let o = 0;
    this.animals.forEach((a, i) => {
      if (!a.alive) return;
      out[o++] = i; out[o++] = a.kind; out[o++] = a.x; out[o++] = a.y;
      out[o++] = Math.floor((a.food * 1000) / (ANIMALS[a.kind].food * FOOD_SCALE));
      out[o++] = a.hunters;
    });
    return out;
  }
}
