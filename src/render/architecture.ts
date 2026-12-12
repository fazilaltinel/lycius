import * as THREE from 'three';
import { AGES } from '../data/ages';
import { EntityKind } from '../data/entities';
import { city } from './city';
import { districts } from './districts';
import { Halls } from './halls';
import { CAP } from './kit';
import { masonryMaterial } from './masonry';
import type { FogLayer } from './fog';

const builders: Partial<Record<EntityKind, (m: Halls) => void>> = {
  [EntityKind.City]: city,
  [EntityKind.Farm]: districts.farm,
  [EntityKind.WoodCamp]: districts.woodCamp,
  [EntityKind.Mine]: districts.mine,
  [EntityKind.Library]: districts.library,
  [EntityKind.Market]: districts.market,
  [EntityKind.Barracks]: districts.barracks,
  [EntityKind.Stable]: districts.stable,
  [EntityKind.SiegeWorks]: districts.workshop,
  [EntityKind.Dock]: districts.dock,
  [EntityKind.Factory]: districts.factory,
  [EntityKind.Airbase]: districts.airbase,
};

/** Building kinds with age-specific art, also used by the development model viewer. */
export const architecturalKinds = Object.keys(builders).map(Number);

const geometry = new Map<number, THREE.BufferGeometry>();

// Completed buildings usually stand still for thousands of frames. Only upload a buffer
// when construction, camera culling or ownership has actually changed its contents.
class BuildingBatch extends THREE.InstancedMesh {
  private changed(index: number, matrix: THREE.Matrix4) {
    const buffer = this.instanceMatrix.array;
    for (let i = 0; i < 16; i++) {
      if (buffer[index * 16 + i] !== Math.fround(matrix.elements[i])) return true;
    }
    return false;
  }

  push(matrix: THREE.Matrix4, color: THREE.Color) {
    if (this.count >= this.instanceMatrix.count) return;
    const index = this.count++;
    if (this.changed(index, matrix)) {
      this.setMatrixAt(index, matrix);
      this.instanceMatrix.needsUpdate = true;
    }
    const rgb = this.instanceColor?.array;
    const offset = 3 * index;
    if (!rgb || rgb[offset] !== Math.fround(color.r) || rgb[offset + 1] !== Math.fround(color.g) || rgb[offset + 2] !== Math.fround(color.b)) {
      this.setColorAt(index, color);
      this.instanceColor!.needsUpdate = true;
    }
  }
}

/** Each scene owns its fog material and instance buffers. Only the immutable geometry is shared. */
export class Architecture {
  private material = masonryMaterial();
  private meshes = new Map<number, BuildingBatch>();

  constructor(private parent: THREE.Object3D, fog: FogLayer) {
    fog.apply(this.material);
  }

  begin() {
    for (const mesh of this.meshes.values()) mesh.count = 0;
  }

  push(kind: EntityKind, age: number, matrix: THREE.Matrix4, tint: THREE.Color) {
    const build = builders[kind];
    if (!build) return false;
    const key = kind * AGES.length + age;
    let mesh = this.meshes.get(key);
    if (!mesh) {
      let geo = geometry.get(key);
      if (!geo) {
        const m = new Halls(age);
        build(m);
        geo = m.geometry();
        // The road markings sit nearly 0.05 above terrain. Hide their ends under the plaza.
        if (kind === EntityKind.City) geo.translate(0, 0.035, 0);
        geometry.set(key, geo);
      }
      mesh = new BuildingBatch(geo, this.material, CAP);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.meshes.set(key, mesh);
      this.parent.add(mesh);
    }
    mesh.push(matrix, tint);
    return true;
  }

  end() {
    for (const mesh of this.meshes.values()) mesh.visible = mesh.count > 0;
  }
}
