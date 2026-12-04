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

  constructor(map: MapData) {
    this.size = map.size;
    const n = map.size * map.size;
    this.terrainBlock = new Uint8Array(n);
    this.buildings = new Uint8Array(n);
    this.occupiedCount = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const t = map.terrain[i] as Terrain;
      this.terrainBlock[i] = !TERRAIN[t].landPassable || map.forest[i] ? 1 : 0;
    }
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
  nearestFree(tx: number, ty: number, maxR = 24): [number, number] | null {
    if (!this.blocked(tx, ty)) return [tx, ty];
    for (let r = 1; r <= maxR; r++) {
      let best: [number, number] | null = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const x = tx + dx;
          const y = ty + dy;
          if (this.blocked(x, y)) continue;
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
