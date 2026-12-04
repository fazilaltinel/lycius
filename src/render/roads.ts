import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { Terrain } from '../data/terrain';
import { MapData } from '../sim/mapgen';
import { footprintRect } from '../sim/placement';
import { eraOf } from './architecture';
import { RenderEnt } from './entities';
import { sampleHeight } from './terrain';

/**
 * Roads, as in RoN: each player's settlements grow a road network. Cities are
 * joined first (minimum spanning tree), then every nearby building gets a
 * branch from its edge to the nearest point of the network, so roads merge
 * and fork like a real town. Routes avoid water, mountains, woods, buildings
 * and steep slopes, are straightened into segments with angled turns, and are
 * drawn as soft-edged ribbons with capped joints. The surface follows the age:
 * dirt path, dirt track, cobbles, paved, asphalt with lane marks. Purely visual.
 */
interface Style { width: number; texture: () => THREE.Texture }

const STYLES: (Style | null)[] = [
  { width: 0.5, texture: () => roadTexture('#a8916f', '#927b5c', null, null) },
  { width: 0.62, texture: () => roadTexture('#a08767', '#8a7356', null, null) },
  { width: 0.72, texture: () => roadTexture('#9b968c', '#7d786f', '#b5afa3', null) },
  { width: 0.82, texture: () => roadTexture('#4b4e51', '#3e4144', '#d9d4c7', '#e4d3b2') },
];

/** Across-width texture: soft shoulders, a darker wheel-worn middle, optional edge and centre lines. */
function roadTexture(base: string, worn: string, edge: string | null, centre: string | null): THREE.Texture {
  const W = 64, H = 64;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  // Ruts / wear in two bands.
  g.fillStyle = worn;
  g.globalAlpha = 0.5;
  g.fillRect(0, H * 0.28, W, H * 0.1);
  g.fillRect(0, H * 0.62, W, H * 0.1);
  g.globalAlpha = 1;
  // Speckle so it does not read as flat paint.
  for (let i = 0; i < 260; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.06)';
    g.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  if (edge) {
    g.fillStyle = edge;
    g.fillRect(0, H * 0.1, W, H * 0.04);
    g.fillRect(0, H * 0.86, W, H * 0.04);
  }
  if (centre) {
    g.fillStyle = centre;
    g.fillRect(0, H * 0.48, W * 0.55, H * 0.04); // dash along u
  }
  // Soft shoulders: alpha falls off at both edges (v = 0 and v = 1).
  const img = g.getImageData(0, 0, W, H);
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const a = Math.min(1, Math.min(v, 1 - v) / 0.14);
    for (let x = 0; x < W; x++) img.data[(y * W + x) * 4 + 3] = Math.round(255 * a * a);
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = 4;
  return t;
}

/** Keep roads outside the city walls. */
const CITY_CLEAR = 2.7;

export class RoadLayer {
  readonly group = new THREE.Group();
  private key = '';
  private materials: (THREE.Material | null)[];

  constructor(private map: MapData, private applyFog: (m: THREE.Material) => void) {
    this.materials = STYLES.map((s) => {
      if (!s) return null;
      const m = new THREE.MeshLambertMaterial({
        map: s.texture(), transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      });
      this.applyFog(m);
      return m;
    });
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
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
    const cost = this.costField(blocks);
    for (const [owner, { cities, others }] of byOwner) {
      const era = eraOf(ages[owner] ?? 0);
      const style = STYLES[era];
      if (!style || !cities.length) continue;
      const S = this.map.size;
      /** Tiles already on this player's network (cheap to reuse, so roads merge). */
      const onNet = new Uint8Array(S * S);
      const netPts: [number, number][] = [];
      const lines: [number, number][][] = [];
      const add = (tiles: number[]) => {
        for (const i of tiles) if (!onNet[i]) { onNet[i] = 1; netPts.push([(i % S) + 0.5, ((i / S) | 0) + 0.5]); }
        lines.push(straighten(tiles.map((i) => [(i % S) + 0.5, ((i / S) | 0) + 0.5] as [number, number])));
      };
      for (const c of cities) {
        // City centres count as network so branches can run straight in.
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
        // Start just outside the footprint, on the side facing the network.
        const [x0, y0, x1, y1] = footprintRect(b.kind, b.fx, b.fy);
        const sx = Math.min(Math.max(px, x0 - 0.5), x1 + 1.5), sz = Math.min(Math.max(pz, y0 - 0.5), y1 + 1.5);
        if (Math.hypot(sx - px, sz - pz) < 1) continue;
        const t = this.route(cost, onNet, sx, sz, px, pz);
        if (t.length > 1) add(t);
      }
      const pos: number[] = [], uv: number[] = [];
      for (const l of lines) this.ribbon(l, style.width, cities, pos, uv);
      if (!pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, this.materials[era]!);
      mesh.receiveShadow = true;
      mesh.renderOrder = 1;
      this.group.add(mesh);
    }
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
    for (const b of blocks) {
      if (b.kind === EntityKind.City) continue; // roads run into cities
      const [x0, y0, x1, y1] = footprintRect(b.kind, b.fx, b.fy);
      for (let y = Math.max(0, y0); y <= Math.min(S - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(S - 1, x1); x++) c[y * S + x] += 25;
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
        let tc = nearEnd(ni) ? Math.min(cost[ni], 2) : cost[ni];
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

  /** Ribbon along a polyline (resampled to hug the terrain), clipped at city walls, with round caps at joints. */
  private ribbon(pts: [number, number][], width: number, cities: RenderEnt[], pos: number[], uv: number[]) {
    const half = width / 2;
    const h = (x: number, z: number) => sampleHeight(this.map, x, z) + 0.045;
    const inCity = (x: number, z: number) => cities.some((c) => Math.hypot(x - c.x, z - c.z) < CITY_CLEAR);
    // Straight segments; resampled only so the strip follows the ground.
    let u = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 1e-3) continue;
      const tx = (x1 - x0) / len, tz = (z1 - z0) / len;
      const nx = -tz * half, nz = tx * half;
      const n = Math.max(1, Math.ceil(len / 0.35));
      for (let k = 0; k < n; k++) {
        const a = k / n, b = (k + 1) / n;
        const ax = x0 + (x1 - x0) * a, az = z0 + (z1 - z0) * a, bx = x0 + (x1 - x0) * b, bz = z0 + (z1 - z0) * b;
        const u0 = (u + len * a) / 1.6, u1 = (u + len * b) / 1.6; // texture repeats every 1.6 tiles (dash length)
        if (inCity(ax, az) || inCity(bx, bz)) continue;
        const L0 = [ax + nx, h(ax + nx, az + nz), az + nz], R0 = [ax - nx, h(ax - nx, az - nz), az - nz];
        const L1 = [bx + nx, h(bx + nx, bz + nz), bz + nz], R1 = [bx - nx, h(bx - nx, bz - nz), bz - nz];
        pos.push(...L0, ...L1, ...R1, ...L0, ...R1, ...R0);
        uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
      }
      u += len;
      // Joint cap: a disc whose texture runs from the centre line out to the soft edge.
      if (i < pts.length - 2 && !inCity(x1, z1)) this.cap(x1, z1, half, u / 1.6, h, pos, uv);
    }
  }

  private cap(x: number, z: number, r: number, u: number, h: (x: number, z: number) => number, pos: number[], uv: number[]) {
    const N = 12;
    const c = [x, h(x, z), z];
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
      const p0x = x + Math.cos(a0) * r, p0z = z + Math.sin(a0) * r, p1x = x + Math.cos(a1) * r, p1z = z + Math.sin(a1) * r;
      pos.push(...c, p1x, h(p1x, p1z), p1z, p0x, h(p0x, p0z), p0z);
      uv.push(u, 0.5, u, 0, u, 0);
    }
  }
}

/**
 * Turn a staircase of tile centres into straight runs with angled turns, as
 * RoN draws its roads: Ramer–Douglas–Peucker simplification.
 */
function straighten(p: [number, number][], eps = 0.75): [number, number][] {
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
