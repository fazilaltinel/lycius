import * as THREE from 'three';
import { hash2 } from '../sim/rng';
import { AGES } from '../data/ages';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { serviceYard, landmark, site } from './landmarks';
import { Chimneys } from './chimneys';
import { city } from './city';
import { districts } from './districts';
import { APRON_RISE } from './flight';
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
export const architecturalKinds = [...Object.keys(builders).map(Number),
  ...Object.values(ENTITY_DEFS).filter(def => def.wonder).map(def => def.kind)];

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
  private clock = { value: 0 };
  /** Keep climate changes in the development viewer independent of the shared geometry. */
  readonly snowCover = { value: 0 };
  private material = masonryMaterial(this.clock, this.snowCover);
  private smoke?: Chimneys;
  private meshes = new Map<number, BuildingBatch>();

  constructor(private parent: THREE.Object3D, private fog: FogLayer, snow = false) {
    this.snowCover.value = +snow;
    fog.apply(this.material);
  }

  begin(now = 0) {
    this.clock.value = now * 0.001;
    for (const mesh of this.meshes.values()) mesh.count = 0;
  }

  push(kind: EntityKind, age: number, matrix: THREE.Matrix4, tint: THREE.Color,
    variant = 0, distant = false, progress = 1000, damaged = false, region = 0) {
    const def = ENTITY_DEFS[kind];
    if (!def.building) return false;
    // Limit additional batches to civic buildings and monuments.
    if (!def.wonder && kind !== EntityKind.City && kind !== EntityKind.Library &&
        kind !== EntityKind.Market && kind !== EntityKind.Barracks) region = 0;
    const build = builders[kind];
    const service = !build && !def.wonder;
    const stage = progress < 1000 ? 1 + Math.floor(progress / 334) : 0;
    if (def.wonder || service) {
      variant = 0;
      age = def.minAge ?? 0;
    }
    if (stage) {
      damaged = distant = false;
      variant = 0;
    }
    // Distant towns keep their distinctive roofs but omit small trim and the ambient effects.
    const key = stage ? -(def.footprint * 4 + stage) :
      (((kind * 7 + region) * AGES.length + age) * 3 + variant) * 4 + Number(distant) * 2 + Number(damaged);
    let mesh = this.meshes.get(key);
    if (!mesh) {
      let geo = geometry.get(key);
      if (!geo) {
        const m = new Halls(age, variant, stage ? 0 : region);
        if (stage) site(m, def.footprint, stage);
        else if (build) build(m);
        else if (def.wonder) {
          landmark(m, kind);
          if (region) for (const sign of [-1, 1]) m.monument(sign * 1.12, 1.72, .088);
        }
        else serviceYard(m, def.footprint);
        if (damaged) {
          for (let i = 0; i < 18; i++) {
            const x = def.footprint * (hash2(i, kind, 3) * 0.52 - 0.12);
            const z = def.footprint * (0.28 + hash2(i, kind, 4) * 0.14);
            const size = 0.09 + hash2(i, kind, 6) * 0.18;
            m.slope(x, z, 0.045, size, size, 0.05 + size * 0.74, 0.08, 0.061, i % 2 ? '#73675a' : '#423e39', 1);
          }
        }
        geo = m.geometry(variant === 1 && kind !== EntityKind.Dock, distant, damaged);
        // The road markings sit nearly 0.05 above terrain. Hide their ends under the plaza.
        if (kind === EntityKind.City && !stage) geo.translate(0, 0.035, 0);
        if (kind === EntityKind.Airbase && !stage) geo.translate(0, APRON_RISE, 0);
        if (kind === EntityKind.OilPlatform && !stage) geo.translate(0, 0.5, 0);
        geometry.set(key, geo);
      }
      mesh = new BuildingBatch(geo, this.material, CAP);
      mesh.receiveShadow = true;
      mesh.castShadow = !distant || def.footprint === 4;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.meshes.set(key, mesh);
      this.parent.add(mesh);
    }
    mesh.push(matrix, tint);
    if (!stage && !distant && this.clock.value && (damaged || kind === EntityKind.Factory || (kind === EntityKind.City && age === 5))) {
      const p = matrix.elements;
      const smoke = this.smoke ??= new Chimneys(this.parent, this.fog);
      const sign = variant === 1 ? -1 : 1;
      if (damaged) smoke.plume(p[12] + 0.27 * sign, p[13] + 0.82, p[14], this.clock.value, true);
      else if (kind === EntityKind.City) smoke.plume(p[12] + 1.16 * sign, p[13] + 2.11, p[14] - 1.18, this.clock.value, false);
      else smoke.plume(p[12] - 0.52 * sign, p[13] + 2, p[14] - 1.2, this.clock.value, false);
    }
    // The bespoke machinery sits on top of its service court.
    return !!stage || !service;
  }

  end() {
    this.smoke?.end();
    for (const mesh of this.meshes.values()) mesh.visible = mesh.count > 0;
  }
}
