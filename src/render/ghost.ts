import * as THREE from 'three';
import { FX } from '../data/palette';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { sampleHeight } from './terrain';

/** Building placement preview: footprint tiles tinted green (valid) or red (invalid). */
export class PlacementGhost {
  readonly group = new THREE.Group();
  private tiles: THREE.Mesh;
  private outline: THREE.LineLoop;
  private fill = new THREE.MeshBasicMaterial({ color: FX.placeOk, transparent: true, opacity: 0.35, depthWrite: false });
  private line = new THREE.LineBasicMaterial({ color: FX.placeOk });

  constructor(private map: MapData) {
    this.tiles = new THREE.Mesh(new THREE.BufferGeometry(), this.fill);
    this.tiles.renderOrder = 4;
    this.outline = new THREE.LineLoop(new THREE.BufferGeometry(), this.line);
    this.outline.renderOrder = 4;
    this.group.add(this.tiles, this.outline);
    this.group.visible = false;
  }

  show(kind: EntityKind, cx: number, cz: number, ok: boolean) {
    const fp = ENTITY_DEFS[kind].footprint;
    const x0 = cx - fp / 2, z0 = cz - fp / 2;
    const n = fp * 2; // half-tile grid so the patch hugs the ground
    const pos: number[] = [];
    const h = (x: number, z: number) => sampleHeight(this.map, x, z) + 0.06;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const ax = x0 + i / 2, az = z0 + j / 2, bx = ax + 0.5, bz = az + 0.5;
        pos.push(ax, h(ax, az), az, ax, h(ax, bz), bz, bx, h(bx, az), az);
        pos.push(bx, h(bx, az), az, ax, h(ax, bz), bz, bx, h(bx, bz), bz);
      }
    }
    this.tiles.geometry.dispose();
    this.tiles.geometry = new THREE.BufferGeometry();
    this.tiles.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const ring: number[] = [];
    const edge = (x: number, z: number) => ring.push(x, h(x, z) + 0.02, z);
    for (let i = 0; i <= n; i++) edge(x0 + i / 2, z0);
    for (let i = 1; i <= n; i++) edge(x0 + fp, z0 + i / 2);
    for (let i = n - 1; i >= 0; i--) edge(x0 + i / 2, z0 + fp);
    for (let i = n - 1; i > 0; i--) edge(x0, z0 + i / 2);
    this.outline.geometry.dispose();
    this.outline.geometry = new THREE.BufferGeometry();
    this.outline.geometry.setAttribute('position', new THREE.Float32BufferAttribute(ring, 3));
    const color = ok ? FX.placeOk : FX.placeBad;
    this.fill.color.set(color);
    this.line.color.set(color);
    this.group.visible = true;
  }

  hide() {
    this.group.visible = false;
  }
}
