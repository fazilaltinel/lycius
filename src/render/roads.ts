import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { Terrain } from '../data/terrain';
import { MapData } from '../sim/mapgen';
import { footprintRect } from '../sim/placement';
import { clearDecor } from './terrain';
import { eraOf } from './architecture';
import { RenderEnt } from './entities';

/**
 * Roads, as in RoN: each player's settlements grow a road network. Cities are
 * joined first (minimum spanning tree), then every nearby building gets a
 * branch from its edge to the nearest point of the network, so roads merge
 * and fork like a real town. Routes avoid water, mountains, woods, buildings
 * and steep slopes, are straightened into segments with angled turns, and are
 * drawn as soft-edged ribbons with capped joints. The surface follows the age:
 * dirt path, dirt track, cobbles, paved, asphalt with lane marks. Purely visual.
 */
/** Per era: road width (tiles) and paint: shoulder, surface, optional edge lines and centre dashes. */
interface Style { width: number; shoulder: string; surface: string; edge?: string; dash?: string }

const STYLES: Style[] = [
  { width: 0.42, shoulder: 'rgba(120,100,70,0.35)', surface: '#a98f6b' },
  { width: 0.55, shoulder: 'rgba(110,92,66,0.4)', surface: '#9c8463' },
  { width: 0.62, shoulder: 'rgba(90,86,80,0.45)', surface: '#8f8a80', edge: '#b4ad9f' },
  { width: 0.7, shoulder: 'rgba(60,62,64,0.5)', surface: '#4a4d50', edge: '#d6d0c2', dash: '#e4d3b2' },
];

/** Keep roads outside the city walls. */
const CITY_CLEAR = 2.7;

export class RoadLayer {
  readonly group = new THREE.Group();
  private key = '';
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  /** Canvas pixels per tile. */
  private px: number;

  /**
   * Roads are painted into a texture draped over a copy of the ground mesh
   * (same vertices, so flattened building pads carry over): canvas strokes give
   * clean round joins and turns, and the roads blend into the terrain like RoN's.
   */
  constructor(private map: MapData, applyFog: (m: THREE.Material) => void, ground?: THREE.Mesh) {
    const S = map.size;
    this.px = Math.max(6, Math.min(12, Math.floor(2048 / S)));
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = S * this.px;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;
    this.texture.anisotropy = 4;
    if (!ground) return;
    const g = ground.geometry as THREE.BufferGeometry;
    const pos = g.attributes.position;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i) / S; uv[i * 2 + 1] = pos.getZ(i) / S; }
    const overlay = new THREE.BufferGeometry();
    overlay.setAttribute('position', pos); // shared: building pads flatten both
    overlay.setAttribute('normal', g.attributes.normal ?? new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3));
    overlay.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (g.index) overlay.setIndex(g.index);
    const mat = new THREE.MeshLambertMaterial({
      map: this.texture, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    applyFog(mat);
    const mesh = new THREE.Mesh(overlay, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  update(ents: Iterable<RenderEnt>, ages: number[]) {
    const byOwner = new Map<number, { cities: RenderEnt[]; others: RenderEnt[] }>();
    const blocks: RenderEnt[] = [];
    for (const e of ents) {
      const d = ENTITY_DEFS[e.kind];
      if (!d.building) continue;
      blocks.push(e);
      if (e.build < 1000 || e.owner < 0) continue;
      const o = byOwner.get(e.owner) ?? byOwner.set(e.owner, { cities: [], others: [] }).get(e.owner)!;
      if (e.kind === EntityKind.City) o.cities.push(e);
      else if (e.kind !== EntityKind.Farm && !d.naval) o.others.push(e);
    }
    const key = blocks.map((b) => `${b.id}:${b.build >= 1000 ? 1 : 0}`).sort().join('.') + '|' + [...byOwner.keys()].map((o) => eraOf(ages[o] ?? 0)).join(',');
    if (key === this.key) return;
    this.key = key;
    const cost = this.costField(blocks);
    const ctx = this.ctx, P = this.px, S = this.map.size;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const allCities: RenderEnt[] = [];
    for (const [owner, { cities, others }] of byOwner) {
      allCities.push(...cities);
      if (!cities.length) continue;
      const style = STYLES[eraOf(ages[owner] ?? 0)];
      const onNet = new Uint8Array(S * S);
      const netPts: [number, number][] = [];
      const lines: [number, number][][] = [];
      const add = (tiles: number[]) => {
        for (const i of tiles) if (!onNet[i]) { onNet[i] = 1; netPts.push([(i % S) + 0.5, ((i / S) | 0) + 0.5]); }
        lines.push(straighten(tiles.map((i) => [(i % S) + 0.5, ((i / S) | 0) + 0.5] as [number, number]), 0.75, (ax, az, bx, bz) => this.clearLine(cost, ax, az, bx, bz)));
      };
      for (const c of cities) {
        const ci = Math.floor(c.z) * S + Math.floor(c.x);
        if (!onNet[ci]) { onNet[ci] = 1; netPts.push([c.x, c.z]); }
      }
      // 1. Cities: minimum spanning tree.
      const inTree = new Set<number>([0]);
      while (inTree.size < cities.length) {
        let best: [number, number, number] | null = null;
        for (const a of inTree) for (let b = 0; b < cities.length; b++) {
          if (inTree.has(b)) continue;
          const d = Math.hypot(cities[a].x - cities[b].x, cities[a].z - cities[b].z);
          if (!best || d < best[2]) best = [a, b, d];
        }
        if (!best) break;
        inTree.add(best[1]);
        if (best[2] > 60) continue;
        const A = cities[best[0]], B = cities[best[1]];
        const t = this.route(cost, onNet, A.x, A.z, B.x, B.z);
        if (t.length > 1) add(t);
      }
      // 2. Buildings near a city, nearest first: a branch to the closest network point.
      const near = others
        .map((b) => ({ b, d: Math.min(...cities.map((c) => Math.hypot(c.x - b.x, c.z - b.z))) }))
        .filter((o) => o.d < 22)
        .sort((p, q) => p.d - q.d || p.b.id - q.b.id);
      for (const { b } of near) {
        let px = 0, pz = 0, bd = Infinity;
        for (const [x, z] of netPts) { const d = (x - b.x) ** 2 + (z - b.z) ** 2; if (d < bd) { bd = d; px = x; pz = z; } }
        if (!isFinite(bd)) continue;
        const [x0, y0, x1, y1] = footprintRect(b.kind, b.fx, b.fy);
        // Start a little off the footprint so the road's rounded end stays off the building (or field).
        const sx = Math.min(Math.max(px, x0 - 0.9), x1 + 1.9), sz = Math.min(Math.max(pz, y0 - 0.9), y1 + 1.9);
        if (Math.hypot(sx - px, sz - pz) < 1) continue;
        const t = this.route(cost, onNet, sx, sz, px, pz);
        if (t.length > 1) add(t);
      }
      // Rocks and other ground clutter under a road are cleared.
      for (const l of lines) for (let i = 0; i < l.length - 1; i++) {
        const [x0, z0] = l[i], [x1, z1] = l[i + 1];
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5));
        for (let k = 0; k <= n; k++) {
          const x = Math.floor(x0 + ((x1 - x0) * k) / n), z = Math.floor(z0 + ((z1 - z0) * k) / n);
          clearDecor(this.map, x - 1, z - 1, x + 1, z + 1);
        }
      }
      // Paint: soft shoulder, edge lines, surface, then centre dashes, all with round joins.
      const stroke = (w: number, color: string, dash?: number[]) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = w * P;
        ctx.setLineDash(dash ? dash.map((d) => d * P) : []);
        for (const l of lines) {
          ctx.beginPath();
          l.forEach(([x, z], i) => (i ? ctx.lineTo(x * P, z * P) : ctx.moveTo(x * P, z * P)));
          ctx.stroke();
        }
      };
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      stroke(style.width + 0.35, style.shoulder);
      if (style.edge) stroke(style.width + 0.08, style.edge);
      stroke(style.width - (style.edge ? 0.04 : 0), style.surface);
      if (style.dash) { ctx.lineCap = 'butt'; stroke(0.05, style.dash, [0.45, 0.4]); }
    }
    // Roads stop at city walls and at the water's edge.
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.setLineDash([]);
    for (const c of allCities) { ctx.beginPath(); ctx.arc(c.x * P, c.z * P, CITY_CLEAR * P, 0, Math.PI * 2); ctx.fill(); }
    for (let i = 0; i < S * S; i++) {
      const t = this.map.terrain[i];
      if (t === Terrain.DeepWater || t === Terrain.Shallows) ctx.fillRect((i % S) * P, ((i / S) | 0) * P, P, P);
    }
    ctx.restore();
    this.texture.needsUpdate = true;
  }

  /** Does a straight run (with the road's width) stay off buildings, farms and water? */
  private clearLine(cost: Float32Array, ax: number, az: number, bx: number, bz: number): boolean {
    const S = this.map.size;
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / 0.2));
    const nx = -(bz - az) / (len || 1) * 0.35, nz = (bx - ax) / (len || 1) * 0.35;
    for (let k = 0; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
      for (const [ox, oz] of [[0, 0], [nx, nz], [-nx, -nz]]) {
        const tx = Math.floor(x + ox), tz = Math.floor(z + oz);
        if (tx < 0 || tz < 0 || tx >= S || tz >= S || !isFinite(cost[tz * S + tx])) return false;
      }
    }
    return true;
  }

  /** Walking cost per tile: Infinity for water and mountains; woods, buildings and slopes cost extra. */
  private costField(blocks: RenderEnt[]): Float32Array {
    const S = this.map.size;
    const c = new Float32Array(S * S);
    for (let i = 0; i < S * S; i++) {
      const t = this.map.terrain[i];
      if (t === Terrain.DeepWater || t === Terrain.Shallows || t === Terrain.Mountain) { c[i] = Infinity; continue; }
      const x = i % S, y = (i / S) | 0;
      const h = this.map.height[i];
      const dh = Math.max(
        x > 0 ? Math.abs(h - this.map.height[i - 1]) : 0, x < S - 1 ? Math.abs(h - this.map.height[i + 1]) : 0,
        y > 0 ? Math.abs(h - this.map.height[i - S]) : 0, y < S - 1 ? Math.abs(h - this.map.height[i + S]) : 0,
      );
      c[i] = 1 + (this.map.forest[i] ? 6 : 0) + dh * 0.25;
    }
    // Roads never run through buildings or farms, and keep a tile clear of them where they can.
    for (const b of blocks) {
      if (b.kind === EntityKind.City) continue; // roads run into cities
      const [x0, y0, x1, y1] = footprintRect(b.kind, b.fx, b.fy);
      for (let y = Math.max(0, y0 - 1); y <= Math.min(S - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - 1); x <= Math.min(S - 1, x1 + 1); x++) {
        const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
        c[y * S + x] = inside ? Infinity : c[y * S + x] + 4;
      }
    }
    // Ore, oil and rare deposits: go around.
    for (const d of this.map.deposits) {
      for (let y = Math.max(0, d.y - 1); y <= Math.min(S - 1, d.y + 1); y++) for (let x = Math.max(0, d.x - 1); x <= Math.min(S - 1, d.x + 1); x++) c[y * S + x] += 30;
    }
    return c;
  }

  /** A* over tiles (8-way); tiles already on the network are cheap. Returns tile indices from start to goal. */
  private route(cost: Float32Array, onNet: Uint8Array, ax: number, az: number, bx: number, bz: number): number[] {
    const S = this.map.size;
    const start = Math.floor(az) * S + Math.floor(ax), goal = Math.floor(bz) * S + Math.floor(bx);
    if (start < 0 || goal < 0 || start >= S * S || goal >= S * S) return [];
    const g = new Map<number, number>();
    const from = new Map<number, number>();
    const open = new MinHeap();
    g.set(start, 0);
    open.push(start, 0);
    const gx = goal % S, gy = (goal / S) | 0;
    const nearEnd = (i: number) => Math.hypot((i % S) + 0.5 - bx, ((i / S) | 0) + 0.5 - bz) < 1.6 || Math.hypot((i % S) + 0.5 - ax, ((i / S) | 0) + 0.5 - az) < 1.6;
    let found = false, steps = 0;
    while (open.size && steps++ < 30000) {
      const cur = open.pop();
      if (cur === goal) { found = true; break; }
      const cx = cur % S, cy = (cur / S) | 0;
      const gc = g.get(cur)!;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= S || ny >= S) continue;
        const ni = ny * S + nx;
        let tc = nearEnd(ni) && isFinite(cost[ni]) ? Math.min(cost[ni], 2) : cost[ni];
        if (!isFinite(tc)) continue;
        if (onNet[ni]) tc = 0.35;
        if (dx && dy && (!isFinite(cost[cy * S + nx]) || !isFinite(cost[ny * S + cx]))) continue; // no corner cutting past water
        const ng = gc + tc * (dx && dy ? 1.4142 : 1);
        if (ng >= (g.get(ni) ?? Infinity)) continue;
        g.set(ni, ng);
        from.set(ni, cur);
        open.push(ni, ng + Math.hypot(nx - gx, ny - gy) * 0.35);
      }
    }
    if (!found) return [];
    const tiles: number[] = [];
    for (let i: number | undefined = goal; i !== undefined; i = from.get(i)) tiles.push(i);
    return tiles.reverse();
  }

}

/**
 * Turn a staircase of tile centres into straight runs with angled turns, as
 * RoN draws its roads: Ramer–Douglas–Peucker simplification.
 */
function straighten(p: [number, number][], eps = 0.75, clear: (ax: number, az: number, bx: number, bz: number) => boolean = () => true): [number, number][] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, az] = p[a], [bx, bz] = p[b];
    const L = Math.hypot(bx - ax, bz - az) || 1;
    let worst = -1, wd = eps;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (az - p[i][1]) - (ax - p[i][0]) * (bz - az)) / L;
      if (d > wd) { wd = d; worst = i; }
    }
    // A straight run must not cut across a building, farm or water: keep the corner then.
    if (worst < 0 && b - a > 1 && !clear(ax, az, bx, bz)) worst = (a + b) >> 1;
    if (worst >= 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

/** Binary min-heap of tile indices keyed by priority. */
class MinHeap {
  private items: number[] = [];
  private keys: number[] = [];
  get size() { return this.items.length; }
  push(item: number, key: number) {
    const it = this.items, ks = this.keys;
    let i = it.length;
    it.push(item); ks.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ks[p] <= ks[i]) break;
      [it[p], it[i]] = [it[i], it[p]]; [ks[p], ks[i]] = [ks[i], ks[p]];
      i = p;
    }
  }
  pop(): number {
    const it = this.items, ks = this.keys;
    const top = it[0];
    const lastI = it.pop()!, lastK = ks.pop()!;
    if (it.length) {
      it[0] = lastI; ks[0] = lastK;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < it.length && ks[l] < ks[m]) m = l;
        if (r < it.length && ks[r] < ks[m]) m = r;
        if (m === i) break;
        [it[m], it[i]] = [it[i], it[m]]; [ks[m], ks[i]] = [ks[i], ks[m]];
        i = m;
      }
    }
    return top;
  }
}
