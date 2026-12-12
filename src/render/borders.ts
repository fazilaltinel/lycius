import * as THREE from 'three';
import { colorOf } from '../data/players';
import { MapData } from '../sim/mapgen';
import { sampleHeight, WATER_Y } from './terrain';

/**
 * National borders as thin ribbons lying on the terrain, drawn on the inside
 * of each owner's edge so two neighbors show both colors side by side.
 */
export class BorderLayer {
  readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  /** Last territory owners (-1 none). */
  owner: Int8Array | null = null;

  constructor(private map: MapData, onMaterial: (m: THREE.Material) => void) {
    onMaterial(this.material);
  }

  set(owner: Int8Array) {
    this.owner = owner;
    const S = this.map.size;
    const pos: number[] = [];
    const col: number[] = [];
    const c = new THREE.Color();
    const indices: number[] = [];
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= S || y >= S ? -2 : owner[y * S + x]);
    // A quarter-tile corner cut takes the staircase out of long diagonals.
    // Opposing owners shift toward the same point along a shared boundary.
    const corner = (x: number, y: number, o: number) => {
      const nw = +(at(x - 1, y - 1) === o), ne = +(at(x, y - 1) === o);
      const sw = +(at(x - 1, y) === o), se = +(at(x, y) === o);
      const count = nw + ne + sw + se;
      const shift = count === 1 ? 0.24 : count === 3 ? -0.24 : 0;
      return new THREE.Vector2(x + (ne + se - nw - sw) * shift, y + (sw + se - nw - ne) * shift);
    };
    // Follow directed edges with the owned tile to the right. At diagonal
    // contacts turn into the same tile so separate territories stay separate.
    const edge = (x: number, y: number, dx: number, dy: number, o: number) => {
      if (at(x + dy, y - dx) === o) return;
      const ahead = at(x + dx, y + dy);
      const turn = ahead !== o ? 1 : at(x + dx + dy, y + dy - dx) === o ? -1 : 0;
      const ex = turn ? -dy * turn : dx, ey = turn ? dx * turn : dy;
      const cx = x + 0.5 + (dx + dy) / 2, cy = y + 0.5 + (dy - dx) / 2;
      const prev = corner(cx - dx, cy - dy, o);
      const pivot = corner(cx, cy, o);
      const next = corner(cx + ex, cy + ey, o);
      const incoming = pivot.clone().sub(prev), outgoing = next.sub(pivot);
      // Quadratic arcs from edge midpoint to midpoint share a tangent.
      // A fine solid line fades inward into a translucent territorial wash.
      for (let i = 0; i <= 4; i++) {
        const t = i / 4, u = 1 - t;
        const px = pivot.x + (t * t * outgoing.x - u * u * incoming.x) / 2;
        const pz = pivot.y + (t * t * outgoing.y - u * u * incoming.y) / 2;
        const tx = u * incoming.x + t * outgoing.x, tz = u * incoming.y + t * outgoing.y;
        const inv = 1 / Math.hypot(tx, tz);
        const v = pos.length / 3;
        const point = (width: number, alpha: number, light: number) => {
          const a = px - tz * inv * width, b = pz + tx * inv * width;
          pos.push(a, Math.max(sampleHeight(this.map, a, b), WATER_Y) + 0.07, b);
          col.push(c.r * light, c.g * light, c.b * light, alpha);
        };
        point(0, 0.96, 0.44);
        point(0.045, 1, 1.35);
        point(0.105, 0.91, 1);
        point(0.13, 0.26, 1);
        point(0.32, 0, 1);
        if (i) for (let j = v; j < v + 4; j++) indices.push(j - 5, j, j + 1, j - 5, j + 1, j - 4);
      }
    };
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const o = owner[y * S + x];
        if (o < 0) continue;
        c.set(colorOf(o).tint);
        edge(x, y, 1, 0, o);
        edge(x, y, 0, 1, o);
        edge(x, y, -1, 0, o);
        edge(x, y, 0, -1, o);
      }
    }
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geo.setIndex(indices);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 1;
    this.group.add(this.mesh);
  }
}
