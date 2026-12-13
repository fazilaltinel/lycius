import { TERRAIN, Terrain } from '../data/terrain';
import { FP } from './fixed';
import { MapData } from './mapgen';

/**
 * Land passability grid. A tile is blocked by terrain (water, mountains),
 * forest, or a building footprint. Buildings are counted so overlapping
 * stamps can be removed safely.
 */
export class PassGrid {
  readonly size: number;
  /** 1 = blocked by terrain or forest (static for now; forests get cut later). */
  readonly terrainBlock: Uint8Array;
  /** Number of blocking building footprints covering the tile. */
  readonly buildings: Uint8Array;
  /** Number of building footprints of any kind (walkable farms included): used for placement. */
  readonly occupiedCount: Uint8Array;

  constructor(map: MapData, readonly mode: 'land' | 'water' = 'land') {
    this.size = map.size;
    const n = map.size * map.size;
    this.terrainBlock = new Uint8Array(n);
    this.buildings = new Uint8Array(n);
    this.occupiedCount = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const t = map.terrain[i] as Terrain;
      this.terrainBlock[i] = mode === 'water'
        ? (TERRAIN[t].navalPassable ? 0 : 1)
        : (!TERRAIN[t].landPassable || map.forest[i] ? 1 : 0);
    }
  }

  private regions: Int32Array | null = null;

  /**
   * Connected land regions (4-neighbour flood fill over terrain and forest,
   * ignoring buildings). -1 for impassable tiles. Computed once, on demand.
   */
  region(tx: number, ty: number): number {
    if (!this.regions) {
      const S = this.size;
      const r = new Int32Array(S * S).fill(-1);
      let next = 0;
      const stack: number[] = [];
      for (let i = 0; i < S * S; i++) {
        if (r[i] !== -1 || this.terrainBlock[i]) continue;
        r[i] = next;
        stack.push(i);
        while (stack.length) {
          const c = stack.pop()!;
          const x = c % S, y = (c / S) | 0;
          if (x > 0 && r[c - 1] === -1 && !this.terrainBlock[c - 1]) { r[c - 1] = next; stack.push(c - 1); }
          if (x < S - 1 && r[c + 1] === -1 && !this.terrainBlock[c + 1]) { r[c + 1] = next; stack.push(c + 1); }
          if (y > 0 && r[c - S] === -1 && !this.terrainBlock[c - S]) { r[c - S] = next; stack.push(c - S); }
          if (y < S - 1 && r[c + S] === -1 && !this.terrainBlock[c + S]) { r[c + S] = next; stack.push(c + S); }
        }
        next++;
      }
      this.regions = r;
    }
    if (!this.inBounds(tx, ty)) return -1;
    return this.regions[ty * this.size + tx];
  }

  /** Region of the nearest walkable tile around (tx, ty), searching a few tiles out. */
  /** Tiles in a land region (0 for none). */
  regionSize(id: number): number {
    if (id < 0) return 0;
    if (!this.regionSizes) {
      this.region(0, 0); // make sure regions are built
      const sizes = new Map<number, number>();
      for (const r of this.regions!) if (r >= 0) sizes.set(r, (sizes.get(r) ?? 0) + 1);
      this.regionSizes = sizes;
    }
    return this.regionSizes.get(id) ?? 0;
  }
  private regionSizes: Map<number, number> | null = null;

  regionNear(tx: number, ty: number, maxR = 4): number {
    for (let r = 0; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const g = this.region(tx + dx, ty + dy);
          if (g >= 0) return g;
        }
      }
    }
    return -1;
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && ty >= 0 && tx < this.size && ty < this.size;
  }

  blocked(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return true;
    const i = ty * this.size + tx;
    return this.terrainBlock[i] === 1 || this.buildings[i] > 0;
  }

  blockedFp(x: number, y: number): boolean {
    return this.blocked(Math.floor(x / FP), Math.floor(y / FP));
  }

  /** Footprint of `fp` tiles centered on a fixed-point position. */
  footprint(x: number, y: number, fp: number): [number, number, number, number] {
    const tx0 = Math.floor(x / FP) - (fp >> 1);
    const ty0 = Math.floor(y / FP) - (fp >> 1);
    return [tx0, ty0, tx0 + fp - 1, ty0 + fp - 1];
  }

  stampBuilding(x: number, y: number, fp: number, delta: 1 | -1, blocks = true): void {
    const [x0, y0, x1, y1] = this.footprint(x, y, fp);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!this.inBounds(tx, ty)) continue;
        const i = ty * this.size + tx;
        if (blocks) this.buildings[i] += delta;
        this.occupiedCount[i] += delta;
      }
    }
  }

  occupied(tx: number, ty: number): boolean {
    return !this.inBounds(tx, ty) || this.occupiedCount[ty * this.size + tx] > 0;
  }

  /** Nearest free tile to (tx, ty) by expanding square rings. Deterministic scan order. */
  nearestFree(tx: number, ty: number, maxR = 24, reserved?: ReadonlySet<number>): [number, number] | null {
    if (!this.blocked(tx, ty) && !reserved?.has(ty * this.size + tx)) return [tx, ty];
    for (let r = 1; r <= maxR; r++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const x = tx + dx;
          const y = ty + dy;
          if (this.blocked(x, y) || reserved?.has(y * this.size + x)) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = [x, y]; }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** True if a straight segment (fixed-point) crosses only free tiles. Samples every 1/4 tile. */
  lineFree(x0: number, y0: number, x1: number, y1: number): boolean {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (FP / 4)));
    for (let s = 0; s <= steps; s++) {
      const x = x0 + Math.trunc((dx * s) / steps);
      const y = y0 + Math.trunc((dy * s) / steps);
      if (this.blockedFp(x, y)) return false;
    }
    return true;
  }
}
