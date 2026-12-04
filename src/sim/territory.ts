/**
 * National borders. Each finished city claims tiles within its border
 * radius; contested tiles go to the nearest city (lower entity id wins ties).
 * The same code runs in the sim and on the client for placement previews.
 */
export interface CitySource {
  id: number;
  owner: number;
  /** Tile-space center (may be fractional on the client, integer tiles in the sim). */
  tx: number;
  ty: number;
  radius: number;
}

export class Territory {
  readonly owner: Int8Array;
  private dist: Int32Array;
  version = 0;

  constructor(readonly size: number) {
    this.owner = new Int8Array(size * size).fill(-1);
    this.dist = new Int32Array(size * size);
  }

  recompute(cities: CitySource[]): void {
    const S = this.size;
    this.owner.fill(-1);
    this.dist.fill(0x7fffffff);
    const sorted = [...cities].sort((a, b) => a.id - b.id);
    for (const c of sorted) {
      const r = c.radius;
      const cx = c.tx, cy = c.ty;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const d2 = dx * dx + dy * dy;
          if (d2 > r * r + r) continue;
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= S || y >= S) continue;
          const i = y * S + x;
          if (d2 < this.dist[i]) {
            this.dist[i] = d2;
            this.owner[i] = c.owner;
          }
        }
      }
    }
    this.version++;
  }

  ownerAt(tx: number, ty: number): number {
    if (tx < 0 || ty < 0 || tx >= this.size || ty >= this.size) return -1;
    return this.owner[ty * this.size + tx];
  }
}
