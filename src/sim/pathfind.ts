import { FP } from './fixed';
import { PassGrid } from './grid';

const ORTHO = 10;
const DIAG = 14;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

/** Min-heap of (key, value) on typed arrays. Ties broken by value for determinism. */
class Heap {
  private keys: Int32Array;
  private vals: Int32Array;
  size = 0;
  constructor(cap: number) {
    this.keys = new Int32Array(cap);
    this.vals = new Int32Array(cap);
  }
  clear() { this.size = 0; }
  private less(a: number, b: number) {
    return this.keys[a] < this.keys[b] || (this.keys[a] === this.keys[b] && this.vals[a] < this.vals[b]);
  }
  private swap(a: number, b: number) {
    let t = this.keys[a]; this.keys[a] = this.keys[b]; this.keys[b] = t;
    t = this.vals[a]; this.vals[a] = this.vals[b]; this.vals[b] = t;
  }
  push(key: number, val: number) {
    if (this.size >= this.keys.length) {
      const k = new Int32Array(this.keys.length * 2); k.set(this.keys); this.keys = k;
      const v = new Int32Array(this.vals.length * 2); v.set(this.vals); this.vals = v;
    }
    let i = this.size++;
    this.keys[i] = key; this.vals[i] = val;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p); i = p;
    }
  }
  /** Pops and returns the value; key available via lastKey. */
  lastKey = 0;
  pop(): number {
    const v = this.vals[0];
    this.lastKey = this.keys[0];
    this.size--;
    if (this.size > 0) {
      this.keys[0] = this.keys[this.size];
      this.vals[0] = this.vals[this.size];
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < this.size && this.less(l, m)) m = l;
        if (r < this.size && this.less(r, m)) m = r;
        if (m === i) break;
        this.swap(i, m); i = m;
      }
    }
    return v;
  }
}

function octile(ax: number, ay: number, bx: number, by: number): number {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return dx > dy ? ORTHO * (dx - dy) + DIAG * dy : ORTHO * (dy - dx) + DIAG * dx;
}

/** Can a unit step from (x,y) in direction d without cutting a blocked corner? */
export function canStep(grid: PassGrid, x: number, y: number, d: number): boolean {
  const nx = x + DX[d];
  const ny = y + DY[d];
  if (grid.blocked(nx, ny)) return false;
  if (d >= 4 && (grid.blocked(x + DX[d], y) || grid.blocked(x, y + DY[d]))) return false;
  return true;
}

export class Pathfinder {
  private g: Int32Array;
  private from: Int32Array;
  private stamp: Uint32Array;
  private closed: Uint32Array;
  private gen = 0;
  private heap: Heap;
  /** Max expanded nodes per search (keeps the tick budget bounded). */
  budget = 12000;

  constructor(private grid: PassGrid) {
    const n = grid.size * grid.size;
    this.g = new Int32Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heap = new Heap(1024);
  }

  /**
   * Path in fixed-point waypoints from (sx,sy) to (gx,gy), both fixed-point.
   * If the goal is unreachable, returns a path to the closest reachable tile.
   * Returns [] if already there.
   */
  find(sx: number, sy: number, gx: number, gy: number): number[] {
    const grid = this.grid;
    const S = grid.size;
    let stx = Math.floor(sx / FP), sty = Math.floor(sy / FP);
    let gtx = Math.floor(gx / FP), gty = Math.floor(gy / FP);
    if (grid.blocked(stx, sty)) {
      const f = grid.nearestFree(stx, sty, 3);
      if (f) [stx, sty] = f;
    }
    let goalX = gx, goalY = gy;
    if (grid.blocked(gtx, gty)) {
      const f = grid.nearestFree(gtx, gty);
      if (!f) return [];
      [gtx, gty] = f;
      goalX = gtx * FP + FP / 2;
      goalY = gty * FP + FP / 2;
    }
    if (stx === gtx && sty === gty) return [goalX, goalY];
    // Different islands / lakes: no route, and no point searching the whole map.
    const rs = grid.region(stx, sty), rg = grid.region(gtx, gty);
    if (rs >= 0 && rg >= 0 && rs !== rg) return [];
    if (grid.lineFree(sx, sy, goalX, goalY)) return [goalX, goalY];

    const gen = ++this.gen;
    const heap = this.heap;
    heap.clear();
    const start = sty * S + stx;
    const goal = gty * S + gtx;
    this.g[start] = 0;
    this.from[start] = -1;
    this.stamp[start] = gen;
    heap.push(octile(stx, sty, gtx, gty), start);
    let best = start;
    let bestH = octile(stx, sty, gtx, gty);
    let expanded = 0;
    let found = false;

    while (heap.size > 0) {
      const cur = heap.pop();
      if (this.closed[cur] === gen) continue;
      this.closed[cur] = gen;
      if (cur === goal) { found = true; break; }
      if (++expanded > this.budget) break;
      const cx = cur % S;
      const cy = (cur / S) | 0;
      const h = octile(cx, cy, gtx, gty);
      if (h < bestH) { bestH = h; best = cur; }
      const cg = this.g[cur];
      for (let d = 0; d < 8; d++) {
        if (!canStep(grid, cx, cy, d)) continue;
        const nx = cx + DX[d];
        const ny = cy + DY[d];
        const ni = ny * S + nx;
        if (this.closed[ni] === gen) continue;
        const ng = cg + (d < 4 ? ORTHO : DIAG);
        if (this.stamp[ni] !== gen || ng < this.g[ni]) {
          this.stamp[ni] = gen;
          this.g[ni] = ng;
          this.from[ni] = cur;
          heap.push(ng + octile(nx, ny, gtx, gty), ni);
        }
      }
    }

    const end = found ? goal : best;
    const tiles: number[] = [];
    for (let c = end; c !== -1; c = this.from[c]) tiles.push(c);
    tiles.reverse();

    // Convert to tile centers, keep exact goal, then string-pull with line-of-sight.
    const pts: number[] = [];
    for (let k = 1; k < tiles.length; k++) {
      const t = tiles[k];
      pts.push((t % S) * FP + FP / 2, ((t / S) | 0) * FP + FP / 2);
    }
    if (found && pts.length >= 2) {
      pts[pts.length - 2] = goalX;
      pts[pts.length - 1] = goalY;
    }
    return smooth(grid, sx, sy, pts);
  }
}

/** Remove waypoints that can be skipped with a clear straight line. */
function smooth(grid: PassGrid, sx: number, sy: number, pts: number[]): number[] {
  if (pts.length <= 2) return pts;
  const out: number[] = [];
  let ax = sx, ay = sy;
  let i = 0;
  const n = pts.length / 2;
  while (i < n) {
    let j = n - 1;
    while (j > i && !grid.lineFree(ax, ay, pts[j * 2], pts[j * 2 + 1])) j--;
    out.push(pts[j * 2], pts[j * 2 + 1]);
    ax = pts[j * 2]; ay = pts[j * 2 + 1];
    i = j + 1;
  }
  return out;
}

/**
 * Flow field for large groups: one Dijkstra from the goal tile over the
 * whole grid; each unit then walks downhill. Costs fit in Uint16.
 */
export class FlowField {
  readonly cost: Uint16Array;
  refs = 0;
  constructor(readonly grid: PassGrid, readonly goalTx: number, readonly goalTy: number) {
    const S = grid.size;
    this.cost = new Uint16Array(S * S).fill(0xffff);
    const heap = new Heap(4096);
    const goal = goalTy * S + goalTx;
    this.cost[goal] = 0;
    heap.push(0, goal);
    while (heap.size > 0) {
      const cur = heap.pop();
      const c = heap.lastKey;
      if (c > this.cost[cur]) continue;
      const cx = cur % S;
      const cy = (cur / S) | 0;
      for (let d = 0; d < 8; d++) {
        if (!canStep(grid, cx, cy, d)) continue;
        const ni = (cy + DY[d]) * S + cx + DX[d];
        const nc = c + (d < 4 ? ORTHO : DIAG);
        if (nc < this.cost[ni] && nc < 0xffff) {
          this.cost[ni] = nc;
          heap.push(nc, ni);
        }
      }
    }
  }

  /** Next tile center (fixed-point) downhill from tile (tx,ty), or null if at goal / unreachable. */
  next(tx: number, ty: number): [number, number] | null {
    const S = this.grid.size;
    const here = this.cost[ty * S + tx];
    if (here === 0 || here === 0xffff) return null;
    let best = -1;
    let bestC = here;
    for (let d = 0; d < 8; d++) {
      if (!canStep(this.grid, tx, ty, d)) continue;
      const c = this.cost[(ty + DY[d]) * S + tx + DX[d]];
      if (c < bestC) { bestC = c; best = d; }
    }
    if (best < 0) return null;
    return [(tx + DX[best]) * FP + FP / 2, (ty + DY[best]) * FP + FP / 2];
  }
}
