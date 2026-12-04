import * as THREE from 'three';
import { PLAYER_COLORS } from '../data/players';
import { MapData } from '../sim/mapgen';
import { sampleHeight } from './terrain';

/**
 * National borders as thin ribbons lying on the terrain, drawn on the inside
 * of each owner's edge so two neighbors show both colors side by side.
 */
export class BorderLayer {
  readonly group = new THREE.Group();
  private mesh: THREE.Mesh | null = null;
  private material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide });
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
    const W = 0.13; // ribbon width (tiles)
    const lift = 0.07;
    const quad = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number) => {
      // Ribbon from a→b, extended inward along (nx, nz), split into 4 segments to follow the ground.
      const seg = 4;
      for (let k = 0; k < seg; k++) {
        const t0 = k / seg, t1 = (k + 1) / seg;
        const x0 = ax + (bx - ax) * t0, z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1, z1 = az + (bz - az) * t1;
        const p = [
          [x0, z0], [x1, z1], [x1 + nx * W, z1 + nz * W],
          [x0, z0], [x1 + nx * W, z1 + nz * W], [x0 + nx * W, z0 + nz * W],
        ];
        for (const [x, z] of p) {
          pos.push(x, sampleHeight(this.map, x, z) + lift, z);
          col.push(c.r, c.g, c.b);
        }
      }
    };
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= S || y >= S ? -2 : owner[y * S + x]);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const o = owner[y * S + x];
        if (o < 0) continue;
        c.set(PLAYER_COLORS[o]?.hex ?? '#ffffff');
        if (at(x - 1, y) !== o) quad(x, y, x, y + 1, 1, 0);
        if (at(x + 1, y) !== o) quad(x + 1, y, x + 1, y + 1, -1, 0);
        if (at(x, y - 1) !== o) quad(x, y, x + 1, y, 0, 1);
        if (at(x, y + 1) !== o) quad(x, y + 1, x + 1, y + 1, 0, -1);
      }
    }
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 1;
    this.group.add(this.mesh);
  }
}
