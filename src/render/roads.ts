import * as THREE from 'three';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { Terrain } from '../data/terrain';
import { MapData } from '../sim/mapgen';
import { eraOf } from './architecture';
import { RenderEnt } from './entities';
import { sampleHeight } from './terrain';

/**
 * Roads, as in RoN: from the Classical age a player's cities are linked by a
 * road network (minimum spanning tree), with spurs to nearby buildings. The
 * surface follows the age: dirt, cobbles, paved, asphalt with lane marks.
 * Purely visual; rebuilt when cities, buildings or ages change.
 */
const STYLE = [
  null,
  { color: '#9a8063', width: 0.55 },
  { color: '#8f8b84', width: 0.65 },
  { color: '#45484b', width: 0.75, lines: '#e4d3b2' },
] as const;

export class RoadLayer {
  readonly group = new THREE.Group();
  private key = '';
  private materials = new Map<string, THREE.Material>();

  constructor(private map: MapData, private applyFog: (m: THREE.Material) => void) {}

  private mat(color: string): THREE.Material {
    let m = this.materials.get(color);
    if (!m) {
      m = new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      this.applyFog(m);
      this.materials.set(color, m);
    }
    return m;
  }

  update(ents: Iterable<RenderEnt>, ages: number[]) {
    const byOwner = new Map<number, RenderEnt[]>();
    for (const e of ents) {
      const d = ENTITY_DEFS[e.kind];
      if (!d.building || e.build < 1000) continue;
      const l = byOwner.get(e.owner) ?? [];
      l.push(e);
      byOwner.set(e.owner, l);
    }
    const key = [...byOwner].map(([o, l]) => `${o}:${eraOf(ages[o] ?? 0)}:${l.map((e) => e.id).sort((a, b) => a - b).join('.')}`).join('|');
    if (key === this.key) return;
    this.key = key;
    for (const c of [...this.group.children]) {
      this.group.remove(c);
      (c as THREE.Mesh).geometry.dispose();
    }
    for (const [owner, list] of byOwner) {
      const era = eraOf(ages[owner] ?? 0);
      const style = STYLE[era];
      if (!style) continue;
      const cities = list.filter((e) => e.kind === EntityKind.City);
      const segs: [number, number, number, number, number][] = [];
      // City network: Prim's minimum spanning tree.
      const inTree = new Set<number>([0]);
      while (cities.length && inTree.size < cities.length) {
        let best: [number, number, number] | null = null;
        for (const a of inTree) for (let b = 0; b < cities.length; b++) {
          if (inTree.has(b)) continue;
          const d = Math.hypot(cities[a].x - cities[b].x, cities[a].z - cities[b].z);
          if (!best || d < best[2]) best = [a, b, d];
        }
        if (!best) break;
        inTree.add(best[1]);
        if (best[2] < 45) segs.push([cities[best[0]].x, cities[best[0]].z, cities[best[1]].x, cities[best[1]].z, style.width]);
      }
      // Spurs from the nearest city to its buildings.
      for (const b of list) {
        if (b.kind === EntityKind.City || b.kind === EntityKind.Farm) continue;
        let near: RenderEnt | null = null, nd = 16;
        for (const c of cities) {
          const d = Math.hypot(c.x - b.x, c.z - b.z);
          if (d < nd) { nd = d; near = c; }
        }
        if (near) segs.push([near.x, near.z, b.x, b.z, style.width * 0.6]);
      }
      const geo = this.ribbons(segs, 0.05);
      if (geo) this.group.add(new THREE.Mesh(geo, this.mat(style.color)));
      if ('lines' in style) {
        const dashes = this.ribbons(segs.filter((s) => s[4] >= style.width).map((s) => [...s.slice(0, 4), 0.06] as [number, number, number, number, number]), 0.07, true);
        if (dashes) this.group.add(new THREE.Mesh(dashes, this.mat(style.lines)));
      }
    }
  }

  /** Flat strips along each segment, draped on the terrain; skips water and city cores. */
  private ribbons(segs: [number, number, number, number, number][], lift: number, dashed = false): THREE.BufferGeometry | null {
    const pos: number[] = [];
    const S = this.map.size;
    const water = (x: number, z: number) => {
      const tx = Math.floor(x), tz = Math.floor(z);
      if (tx < 0 || tz < 0 || tx >= S || tz >= S) return true;
      const t = this.map.terrain[tz * S + tx];
      return t === Terrain.DeepWater || t === Terrain.Shallows;
    };
    for (const [x0, z0, x1, z1, w] of segs) {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 1) continue;
      const nx = -(z1 - z0) / len * (w / 2), nz = (x1 - x0) / len * (w / 2);
      const steps = Math.ceil(len / 0.5);
      for (let k = 0; k < steps; k++) {
        if (dashed && k % 3 === 2) continue;
        const t0 = k / steps, t1 = (k + 1) / steps;
        const ax = x0 + (x1 - x0) * t0, az = z0 + (z1 - z0) * t0;
        const bx = x0 + (x1 - x0) * t1, bz = z0 + (z1 - z0) * t1;
        // Start outside the city walls and stop at water.
        if (Math.hypot(ax - x0, az - z0) < 2.6 && segs.length && w > 0.2) continue;
        if (Math.hypot(bx - x1, bz - z1) < 2.0) continue;
        if (water(ax, az) || water(bx, bz)) continue;
        const h = (x: number, z: number) => sampleHeight(this.map, x, z) + lift;
        const p = [
          [ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz],
          [ax + nx, az + nz], [bx - nx, bz - nz], [ax - nx, az - nz],
        ];
        for (const [x, z] of p) pos.push(x, h(x, z), z);
      }
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  }
}
