import * as THREE from 'three';
import { FX } from '../data/palette';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { PLAYER_COLORS } from '../data/players';
import { MapData } from '../sim/mapgen';
import { FP } from '../sim/fixed';
import { SNAP_STRIDE } from '../protocol';
import { sampleHeight } from './terrain';
import { FogLayer } from './fog';

const CAP = 2048;

/** Interpolated render view of one sim entity. */
export interface RenderEnt {
  id: number;
  kind: number;
  owner: number;
  hp: number;
  px: number; pz: number; // previous snapshot
  x: number; z: number;   // current snapshot
  rx: number; rz: number; // rendered (interpolated)
  heading: number;
  /** Visible to the local player this frame. */
  seen: boolean;
  /** Construction progress ‰ (1000 = finished). */
  build: number;
  task: number;
  working: boolean;
  /** Workers (buildings) or task target (units). */
  aux: number;
  /** Raw fixed-point position. */
  fx: number;
  fy: number;
}

function part(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo.index ? geo.toNonIndexed() : geo;
}

/** Instanced model: a neutral part (vertex colors) and a team-tinted part. */
class InstancedModel {
  neutral: THREE.InstancedMesh;
  team: THREE.InstancedMesh;
  count = 0;
  constructor(neutralGeo: THREE.BufferGeometry, teamGeo: THREE.BufferGeometry, parent: THREE.Object3D) {
    this.neutral = new THREE.InstancedMesh(neutralGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), CAP);
    this.team = new THREE.InstancedMesh(teamGeo, new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), CAP);
    for (const m of [this.neutral, this.team]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      parent.add(m);
    }
  }
  begin() { this.count = 0; }
  push(mat: THREE.Matrix4, color: THREE.Color) {
    const i = this.count++;
    this.neutral.setMatrixAt(i, mat);
    this.team.setMatrixAt(i, mat);
    this.team.setColorAt(i, color);
  }
  end() {
    this.neutral.count = this.team.count = this.count;
    this.neutral.instanceMatrix.needsUpdate = true;
    this.team.instanceMatrix.needsUpdate = true;
    if (this.team.instanceColor) this.team.instanceColor.needsUpdate = true;
  }
}

function citizenModel(parent: THREE.Object3D) {
  const legs = part(new THREE.CylinderGeometry(0.09, 0.1, 0.28, 6).translate(0, 0.14, 0), '#5b4a3c');
  const head = part(new THREE.SphereGeometry(0.1, 8, 6).translate(0, 0.66, 0), '#e7c3a2');
  const tool = part(new THREE.BoxGeometry(0.03, 0.4, 0.03).translate(0.17, 0.4, 0.05), '#8a6a4a');
  const body = new THREE.CylinderGeometry(0.11, 0.14, 0.32, 6).translate(0, 0.44, 0);
  return new InstancedModel(mergeGeometries([legs, head, tool])!, body, parent);
}

function scoutModel(parent: THREE.Object3D) {
  const horse = part(new THREE.BoxGeometry(0.22, 0.24, 0.7).translate(0, 0.38, 0), '#7a5a3f');
  const neck = part(new THREE.BoxGeometry(0.14, 0.32, 0.14).rotateX(-0.5).translate(0, 0.58, -0.32), '#7a5a3f');
  const legs = part(new THREE.BoxGeometry(0.2, 0.28, 0.6).translate(0, 0.14, 0), '#5d4330');
  const head = part(new THREE.SphereGeometry(0.08, 8, 6).translate(0, 0.98, 0.02), '#e7c3a2');
  const rider = new THREE.CylinderGeometry(0.09, 0.12, 0.34, 6).translate(0, 0.72, 0.04);
  return new InstancedModel(mergeGeometries([horse, neck, legs, head])!, rider, parent);
}

/** City: keep + surrounding houses. Team color on the roofs and banner. */
function cityModel(parent: THREE.Object3D) {
  const stone = '#b9b2a3';
  const wood = '#9b7a58';
  const neutral: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.BoxGeometry(1.6, 1.4, 1.6).translate(0, 0.7, 0), stone));
  neutral.push(part(new THREE.CylinderGeometry(0.32, 0.36, 2.0, 8).translate(0.85, 1.0, 0.85), stone));
  neutral.push(part(new THREE.CylinderGeometry(0.32, 0.36, 2.0, 8).translate(-0.85, 1.0, -0.85), stone));
  neutral.push(part(new THREE.CylinderGeometry(0.02, 0.02, 1.0, 4).translate(0, 2.3, 0), '#5d4330'));
  team.push(new THREE.ConeGeometry(1.25, 0.8, 4).rotateY(Math.PI / 4).translate(0, 1.8, 0));
  team.push(new THREE.ConeGeometry(0.42, 0.6, 8).translate(0.85, 2.3, 0.85));
  team.push(new THREE.ConeGeometry(0.42, 0.6, 8).translate(-0.85, 2.3, -0.85));
  team.push(new THREE.BoxGeometry(0.4, 0.24, 0.02).translate(0.2, 2.65, 0));
  const houses: [number, number, number][] = [[2.1, -0.6, 0.2], [-2.0, 0.9, 1.1], [1.0, 2.1, 0.5], [-1.2, -2.0, -0.3], [2.0, 1.6, 0.8], [-2.2, -1.0, 0.9]];
  for (const [hx, hz, rot] of houses) {
    neutral.push(part(new THREE.BoxGeometry(0.7, 0.5, 0.55).rotateY(rot).translate(hx, 0.25, hz), wood));
    team.push(new THREE.ConeGeometry(0.55, 0.4, 4).rotateY(rot + Math.PI / 4).translate(hx, 0.7, hz));
  }
  // low stone ring wall segments
  for (let a = 0; a < 12; a++) {
    if (a === 3) continue; // gate
    const ang = (a / 12) * Math.PI * 2;
    neutral.push(
      part(new THREE.BoxGeometry(1.25, 0.35, 0.18).rotateY(-ang + Math.PI / 2).translate(Math.cos(ang) * 3.1, 0.17, Math.sin(ang) * 3.1), stone),
    );
  }
  const teamGeo = mergeGeometries(team.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  return new InstancedModel(mergeGeometries(neutral)!, teamGeo, parent);
}

/** Farm: tilled 3×3 field with crop rows and a small hut (team roof). */
function farmModel(parent: THREE.Object3D) {
  const neutral: THREE.BufferGeometry[] = [];
  const team: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.BoxGeometry(2.9, 0.08, 2.9).translate(0, 0.04, 0), '#7a5c3e'));
  for (let i = 0; i < 6; i++) {
    const z = -1.15 + i * 0.4;
    neutral.push(part(new THREE.BoxGeometry(2.0, 0.16, 0.16).translate(-0.3, 0.12, z), i % 2 ? '#c9b458' : '#a7b84f'));
  }
  neutral.push(part(new THREE.BoxGeometry(0.5, 0.4, 0.5).translate(1.1, 0.2, -1.05), '#9b7a58'));
  team.push(new THREE.ConeGeometry(0.42, 0.34, 4).rotateY(Math.PI / 4).translate(1.1, 0.57, -1.05));
  // fence posts on the corners
  for (const [fx, fz] of [[-1.42, -1.42], [1.42, 1.42], [-1.42, 1.42]]) {
    neutral.push(part(new THREE.BoxGeometry(0.07, 0.3, 0.07).translate(fx, 0.15, fz), '#6b4f3a'));
  }
  const teamGeo = mergeGeometries(team.map((g) => (g.index ? g.toNonIndexed() : g)))!;
  return new InstancedModel(mergeGeometries(neutral)!, teamGeo, parent);
}

/** Woodcutter's camp: hut, log pile and chopping block. */
function woodCampModel(parent: THREE.Object3D) {
  const neutral: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.BoxGeometry(0.9, 0.6, 0.8).translate(-0.3, 0.3, -0.2), '#8a6a4a'));
  for (let i = 0; i < 3; i++) {
    neutral.push(part(new THREE.CylinderGeometry(0.11, 0.11, 1.0, 6).rotateZ(Math.PI / 2).translate(0.35, 0.11 + (i === 2 ? 0.19 : 0), 0.45 + (i === 2 ? 0 : i * 0.22 - 0.11)), '#a07a52'));
  }
  neutral.push(part(new THREE.CylinderGeometry(0.16, 0.18, 0.22, 7).translate(0.55, 0.11, -0.45), '#7a5a3f'));
  const roof = new THREE.ConeGeometry(0.72, 0.45, 4).rotateY(Math.PI / 4).translate(-0.3, 0.82, -0.2);
  return new InstancedModel(mergeGeometries(neutral)!, roof, parent);
}

/** Mine: rocky mound with a timbered entrance and a shed (team roof). */
function mineModel(parent: THREE.Object3D) {
  const neutral: THREE.BufferGeometry[] = [];
  neutral.push(part(new THREE.DodecahedronGeometry(0.85, 0).scale(1, 0.6, 1).translate(-0.15, 0.25, -0.2), '#7d7a78'));
  neutral.push(part(new THREE.BoxGeometry(0.42, 0.42, 0.1).translate(-0.15, 0.25, 0.42), '#2a2520'));
  neutral.push(part(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(-0.4, 0.25, 0.48), '#6b4f3a'));
  neutral.push(part(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(0.1, 0.25, 0.48), '#6b4f3a'));
  neutral.push(part(new THREE.BoxGeometry(0.6, 0.08, 0.1).translate(-0.15, 0.52, 0.48), '#6b4f3a'));
  neutral.push(part(new THREE.BoxGeometry(0.5, 0.4, 0.45).translate(0.62, 0.2, 0.35), '#9b7a58'));
  neutral.push(part(new THREE.BoxGeometry(0.3, 0.16, 0.2).translate(0.15, 0.1, 0.8), '#5d4330'));
  const roof = new THREE.ConeGeometry(0.42, 0.3, 4).rotateY(Math.PI / 4).translate(0.62, 0.55, 0.35);
  return new InstancedModel(mergeGeometries(neutral)!, roof, parent);
}

export class EntityRenderer {
  readonly group = new THREE.Group();
  readonly ents = new Map<number, RenderEnt>();
  private models: Record<number, InstancedModel>;
  private rings: THREE.InstancedMesh;
  private bigRings: THREE.InstancedMesh;
  private lastSnapTime = 0;
  private colors = PLAYER_COLORS.map((c) => new THREE.Color(c.hex));
  private scaffold = new THREE.Color('#9b8f7a');
  selected = new Set<number>();

  /** The local player; other players' units are hidden outside your vision. */
  localPlayer = 0;

  constructor(private map: MapData, private fog: FogLayer) {
    this.models = {
      [EntityKind.City]: cityModel(this.group),
      [EntityKind.Citizen]: citizenModel(this.group),
      [EntityKind.Scout]: scoutModel(this.group),
      [EntityKind.Farm]: farmModel(this.group),
      [EntityKind.WoodCamp]: woodCampModel(this.group),
      [EntityKind.Mine]: mineModel(this.group),
    };
    const ringGeo = new THREE.RingGeometry(0.34, 0.42, 24).rotateX(-Math.PI / 2);
    this.rings = new THREE.InstancedMesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: FX.select, transparent: true, opacity: 0.95, depthWrite: false }),
      CAP,
    );
    this.rings.frustumCulled = false;
    this.rings.renderOrder = 2;
    this.group.add(this.rings);
    // Building ring: band is ~0.1 tile after scaling by 8.5.
    this.bigRings = new THREE.InstancedMesh(
      new THREE.RingGeometry(0.4, 0.412, 64).rotateX(-Math.PI / 2),
      this.rings.material,
      64,
    );
    this.bigRings.frustumCulled = false;
    this.bigRings.renderOrder = 2;
    this.group.add(this.bigRings);
  }

  applySnapshot(buf: Int32Array, count: number, now: number) {
    const seen = new Set<number>();
    for (let n = 0; n < count; n++) {
      const o = n * SNAP_STRIDE;
      const id = buf[o];
      const x = buf[o + 3] / FP;
      const z = buf[o + 4] / FP;
      seen.add(id);
      let e = this.ents.get(id);
      if (!e) {
        e = {
          id, kind: buf[o + 1], owner: buf[o + 2], hp: buf[o + 5], px: x, pz: z, x, z, rx: x, rz: z, heading: 0, seen: false,
          build: 0, task: 0, working: false, aux: 0, fx: 0, fy: 0,
        };
        this.ents.set(id, e);
      } else {
        e.px = e.rx; e.pz = e.rz;
        e.x = x; e.z = z;
        e.hp = buf[o + 5];
        e.owner = buf[o + 2];
        if (Math.abs(x - e.px) + Math.abs(z - e.pz) > 1e-3) e.heading = Math.atan2(x - e.px, z - e.pz);
      }
      e.fx = buf[o + 3];
      e.fy = buf[o + 4];
      e.build = buf[o + 6];
      e.task = buf[o + 7] & 3;
      e.working = (buf[o + 7] & 4) !== 0;
      e.aux = buf[o + 8];
    }
    for (const id of this.ents.keys()) if (!seen.has(id)) { this.ents.delete(id); this.selected.delete(id); }
    this.lastSnapTime = now;
  }

  update(now: number, tickMs: number) {
    const a = Math.min(1, (now - this.lastSnapTime) / tickMs);
    for (const m of Object.values(this.models)) m.begin();
    const mat = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const v = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const scl = new THREE.Vector3();
    let r = 0;
    let br = 0;
    for (const e of this.ents.values()) {
      e.rx = e.px + (e.x - e.px) * a;
      e.rz = e.pz + (e.z - e.pz) * a;
      e.seen = e.owner === this.localPlayer || (e.kind === EntityKind.City ? this.fog.exploredAt(e.rx, e.rz) : this.fog.visibleAt(e.rx, e.rz));
      if (!e.seen) { this.selected.delete(e.id); continue; }
      const def = ENTITY_DEFS[e.kind];
      let y: number;
      if (def.building) {
        // Sit on the lowest corner so buildings never float on slopes.
        const h = def.footprint / 2;
        y = Math.min(
          sampleHeight(this.map, e.rx - h, e.rz - h), sampleHeight(this.map, e.rx + h, e.rz - h),
          sampleHeight(this.map, e.rx - h, e.rz + h), sampleHeight(this.map, e.rx + h, e.rz + h),
          sampleHeight(this.map, e.rx, e.rz),
        );
        q.identity();
        const k = e.build >= 1000 ? 1 : 0.12 + 0.88 * (e.build / 1000);
        mat.compose(v.set(e.rx, y, e.rz), q, scl.set(1, k, 1));
        this.models[e.kind]?.push(mat, e.build >= 1000 ? (this.colors[e.owner] ?? this.colors[0]) : this.scaffold);
      } else {
        y = sampleHeight(this.map, e.rx, e.rz);
        // Working citizens bob gently so the economy looks alive.
        const bob = e.working ? Math.abs(Math.sin(now / 180 + e.id)) * 0.06 : 0;
        q.setFromAxisAngle(up, e.heading);
        mat.compose(v.set(e.rx, y + bob, e.rz), q, one);
        this.models[e.kind]?.push(mat, this.colors[e.owner] ?? this.colors[0]);
      }
      if (this.selected.has(e.id)) {
        // Rings keep a thin, constant stroke: scale the radius, not the band.
        const s = def.building ? (def.footprint * 0.62 + 0.5) / 0.4 : 1;
        mat.compose(v.set(e.rx, y + 0.05, e.rz), q.identity(), new THREE.Vector3(s, 1, s));
        if (s > 1) { this.bigRings.setMatrixAt(br++, mat); continue; }
        this.rings.setMatrixAt(r++, mat);
      }
    }
    for (const m of Object.values(this.models)) m.end();
    this.rings.count = r;
    this.bigRings.count = br;
    this.bigRings.instanceMatrix.needsUpdate = true;
    this.rings.instanceMatrix.needsUpdate = true;
  }
}
