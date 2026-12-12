import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { Terrain } from '../data/terrain';
import { MapData } from '../sim/mapgen';
import { footprintRect } from '../sim/placement';
import { detailTile } from './surfaces';
import { sampleHeight } from './terrain';
import type { RenderEnt } from './entities';

/**
 * Roads, as in RoN: each player's settlements grow a road network. Cities are
 * joined first (minimum spanning tree), then every nearby building gets a
 * branch from its edge to the nearest point of the network, so roads merge
 * and fork like a real town. Routes avoid water, mountains, woods, buildings
 * and steep slopes, are straightened into segments with angled turns, and are
 * drawn as soft-edged ribbons with capped joints. The surface follows the age:
 * dirt path, dirt track, cobbles, paved, asphalt with lane marks. Purely visual.
 */
const eraOf = (age: number) => Math.min(3, Math.floor(age / 2));

/** Per era: road width (tiles) and paint: optional shoulder, optional edge lines, surface, optional centre dashes. */
interface Style { width: number; shoulder?: string; surface: string; edge?: string; dash?: string }

const STYLES: Style[] = [
  { width: 0.42, surface: '#a58c68' },
  { width: 0.55, surface: '#9a8262' },
  { width: 0.62, shoulder: '#7d786d', surface: '#8f8a80', edge: '#b4ad9f' },
  { width: 0.7, shoulder: '#6a6c6a', surface: '#4a4d50', edge: '#d6d0c2', dash: '#e4d3b2' },
];

const PATH: Style = { width: .3, surface: STYLES[0].surface };

// End the half-tile road segments just under the square plinth, including on diagonals.
const CITY_CLEAR = ENTITY_DEFS[EntityKind.City].footprint / 2 - 0.3;

/** An unobstructed stretch of street for foot traffic and verge planting. */
export interface Street {
  x: number; z: number; dx: number; dz: number; length: number; width: number;
}

/** Rebuild the network and its walkable stretches together when a plot changes. */
export class RoadLayer {
  readonly streets: Street[] = [];
  readonly group = new THREE.Group();
  private key = '';
  private materials = new Map<string, THREE.Material>();

  /**
   * Roads are real geometry (flat strips with round joins and caps, layered
   * shoulder / edge lines / surface / lane dashes), so they stay crisp at any zoom.
   */
  constructor(private map: MapData, private applyFog: (m: THREE.Material) => void, _ground?: THREE.Mesh) {}

  private mat(color: string, layer: number): THREE.Material {
    const k = `${color}:${layer}`;
    let m = this.materials.get(k);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: -2 - layer, polygonOffsetUnits: -2 - layer });
      // Project the same grain across the strips and round joins, keeping
      // painted lines crisp and dirt tracks rougher than paved roads.
      if (layer === 2) {
        const rough = color === STYLES[0].surface || color === STYLES[1].surface;
        m.customProgramCacheKey = () => 'road';
        m.onBeforeCompile = (shader) => {
          shader.uniforms.detail = { value: detailTile() };
          shader.uniforms.wear = { value: rough ? 1 : 0.42 };
          shader.vertexShader = 'varying vec3 vRoad;\n' + shader.vertexShader.replace('#include <begin_vertex>',
            '#include <begin_vertex>\nvRoad = vec3(position.xz, uv.x);');
          shader.fragmentShader = 'varying vec3 vRoad; uniform sampler2D detail; uniform float wear;\n'
            + shader.fragmentShader.replace('#include <color_fragment>', `
              #include <color_fragment>
              vec3 stone = texture2D(detail, vRoad.xy / 4.0).rgb;
              // Paired cart ruts and a broken, dustier shoulder on unpaved tracks.
              float across = abs(vRoad.z + (stone.g - .5) * .21);
              float rut = 1. - smoothstep(.03, .21, abs(across - .56));
              float dirt = step(.9, wear) * (1. - smoothstep(.07, .27, fwidth(across)));
              diffuseColor.rgb *= 1. + dirt * (.16 * smoothstep(.72, 1., across) - .19 * rut);
              diffuseColor.rgb *= 1.0 + wear * (dot(stone - 0.5, vec3(0.56, -0.18, 0.66))); `);
        };
      }
      this.applyFog(m);
      this.materials.set(k, m);
    }
    return m;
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
      else if (e.kind !== EntityKind.OilPlatform && !d.naval) o.others.push(e);
    }
    const key = blocks.map((b) => `${b.id}:${b.gen}:${b.owner}:${b.fx}:${b.fy}:${b.kind}:${b.build >= 1000 ? 1 : 0}`).sort().join('.') + '|' + [...byOwner.keys()].map((o) => eraOf(ages[o] ?? 0)).join(',');
    if (key === this.key) return;
    this.key = key;
    this.streets.length = 0;
    const cost = this.costField(blocks);
    const S = this.map.size;
    for (const c of [...this.group.children]) { this.group.remove(c); (c as THREE.Mesh).geometry.dispose(); }
    const allCities: RenderEnt[] = [];
    const owners: { style: Style; lines: [number, number][][] }[] = [];
    for (const [owner, { cities, others }] of byOwner) {
      allCities.push(...cities);
      if (!cities.length) continue;
      const style = STYLES[eraOf(ages[owner] ?? 0)];
      const onNet = new Uint8Array(S * S);
      const netPts: [number, number][] = [];
      const lines: [number, number][][] = [];
      const paths: [number, number][][] = [];
      const add = (tiles: number[], plot?: RenderEnt) => {
        for (const i of tiles) if (!onNet[i]) { onNet[i] = 1; netPts.push([(i % S) + 0.5, ((i / S) | 0) + 0.5]); }
        const line = straighten(tiles.map(i => [(i % S) + .5, Math.floor(i / S) + .5] as [number, number]),
          .75, (ax, az, bx, bz) => this.clearLine(cost, ax, az, bx, bz));
        const farm = plot?.kind === EntityKind.Farm;
        if (plot) {
          // Bring the rounded cap to the plot boundary, including on corner approaches.
          const [x, z] = line[0];
          const dx = plot.x - x, dz = plot.z - z;
          const span = Math.max(Math.abs(dx), Math.abs(dz));
          const radius = ENTITY_DEFS[plot.kind].footprint / 2 + (farm ? PATH : style).width * .42;
          if (span > radius) line.unshift([plot.x - dx * radius / span, plot.z - dz * radius / span]);
        }
        (farm ? paths : lines).push(line);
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
        .sort((p, q) => +(p.b.kind === EntityKind.Farm) - +(q.b.kind === EntityKind.Farm) || p.d - q.d || p.b.id - q.b.id);
      for (const { b } of near) {
        let px = 0, pz = 0, bd = Infinity;
        for (const [x, z] of netPts) { const d = (x - b.x) ** 2 + (z - b.z) ** 2; if (d < bd) { bd = d; px = x; pz = z; } }
        if (!isFinite(bd)) continue;
        const [x0, y0, x1, y1] = footprintRect(b.kind, b.fx, b.fy);
        // Start a little off the footprint so the road's rounded end stays off the building (or field).
        const sx = Math.min(Math.max(px, x0 - 0.9), x1 + 1.9), sz = Math.min(Math.max(pz, y0 - 0.9), y1 + 1.9);
        if (Math.hypot(sx - px, sz - pz) < 1) continue;
        const t = this.route(cost, onNet, sx, sz, px, pz);
        if (t.length > 1) add(t, b);
      }
      if (paths.length) owners.push({ style: PATH, lines: paths });
      owners.push({ style, lines });
    }
    for (const { style, lines } of owners) {
      for (const line of lines) this.walkable(line, cost, allCities, style.width);
      const layers: [number, string | undefined, boolean][] = [
        [style.width + 0.22, style.shoulder, false],
        [style.width + 0.08, style.edge, false],
        [style.width - (style.edge ? 0.04 : 0), style.surface, false],
        [0.05, style.dash, true],
      ];
      layers.forEach(([w, color, dashed], layer) => {
        if (!color) return;
        const geo = this.strips(lines, w, style === PATH ? .025 : .03 + layer * .006, allCities, dashed);
        if (!geo) return;
        const mesh = new THREE.Mesh(geo, this.mat(color, layer));
        mesh.receiveShadow = true;
        this.group.add(mesh);
      });
    }
  }

  private walkable(line: [number, number][], cost: Float32Array, cities: RenderEnt[], width: number) {
    const S = this.map.size;
    for (let i = 1; i < line.length; i++) {
      const [x, z] = line[i - 1], [bx, bz] = line[i];
      const length = Math.hypot(bx - x, bz - z);
      if (length < 1.5) continue;
      const dx = (bx - x) / length, dz = (bz - z) / length;
      let start = 0;
      for (let d = 0; d <= length + .25; d += .25) {
        const a = x + dx * d, b = z + dz * d;
        const tile = Math.floor(b) * S + Math.floor(a);
        if (d <= length && isFinite(cost[tile]) && !this.map.forest[tile] &&
            !cities.some(c => Math.max(Math.abs(a - c.x), Math.abs(b - c.z)) < 2.15)) continue;
        if (d - start >= 1.75) {
          this.streets.push({ x: x + dx * start, z: z + dz * start, dx, dz, length: d - start - .25, width });
        }
        start = d + .25;
      }
    }
  }

  /** Flat strips of width w along every line, with discs at joints and ends (round joins); clipped at cities and water. */
  private strips(lines: [number, number][][], w: number, lift: number, cities: RenderEnt[], dashed: boolean): THREE.BufferGeometry | null {
    const S = this.map.size;
    const pos: number[] = [], uv: number[] = [];
    const h = (x: number, z: number) => sampleHeight(this.map, x, z) + lift;
    const out = (x: number, z: number) => {
      if (cities.some((c) => Math.max(Math.abs(x - c.x), Math.abs(z - c.z)) < CITY_CLEAR)) return true;
      const tx = Math.floor(x), tz = Math.floor(z);
      if (tx < 0 || tz < 0 || tx >= S || tz >= S) return true;
      const t = this.map.terrain[tz * S + tx];
      return t === Terrain.DeepWater || t === Terrain.Shallows;
    };
    const half = w / 2;
    const quad = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number) => {
      const p = [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax + nx, az + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
      uv.push(1, 0, 1, 0, -1, 0, 1, 0, -1, 0, -1, 0);
      for (const [x, z] of p) pos.push(x, h(x, z), z);
    };
    const disc = (x: number, z: number) => {
      if (out(x, z)) return;
      const N = 12;
      for (let k = 0; k < N; k++) {
        const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
        const x0 = x + Math.cos(a0) * half, z0 = z + Math.sin(a0) * half, x1 = x + Math.cos(a1) * half, z1 = z + Math.sin(a1) * half;
        uv.push(0, 0, 1, 0, 1, 0);
        pos.push(x, h(x, z), z, x1, h(x1, z1), z1, x0, h(x0, z0), z0);
      }
    };
    for (const l of lines) {
      let u = 0;
      for (let i = 0; i < l.length - 1; i++) {
        const [x0, z0] = l[i], [x1, z1] = l[i + 1];
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 1e-3) continue;
        const nx = (-(z1 - z0) / len) * half, nz = ((x1 - x0) / len) * half;
        const step = dashed ? 0.425 : 0.5;
        const n = Math.max(1, Math.ceil(len / step));
        for (let k = 0; k < n; k++) {
          const a = k / n, b = (k + 1) / n;
          const ax = x0 + (x1 - x0) * a, az = z0 + (z1 - z0) * a, bx = x0 + (x1 - x0) * b, bz = z0 + (z1 - z0) * b;
          if (out((ax + bx) / 2, (az + bz) / 2)) continue;
          if (dashed && Math.floor((u + len * a) / 0.85) % 2 === 1) continue;
          quad(ax, az, bx, bz, nx, nz);
        }
        u += len;
        if (!dashed) disc(x1, z1);
      }
      if (!dashed && l.length) disc(l[0][0], l[0][1]);
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const nor = new Float32Array(pos.length);
    for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    return g;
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
