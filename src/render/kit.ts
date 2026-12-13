import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Model-building kit shared by every renderer model. */

export const CAP = 2048;

export const WOOD = '#8a6a4a', DARK_WOOD = '#5d4330', SKIN = '#e2bf9c', IRON = '#9aa1a6', BRONZE = '#b8925a', STONE = '#b4ab99';
export const KHAKI = '#7d7457', OLIVE = '#5e6447', GUNMETAL = '#3c4044';

/** Bake a flat color into a geometry (as vertex colors) and de-index it for merging. */
export function part(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const c = new THREE.Color(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo.index ? geo.toNonIndexed() : geo;
}

/** Only upload the occupied prefix of each instance attribute. Keep ranges
 * across frames because WebGL clears the list after consuming the update. */
export function instanceUpdates(mesh: THREE.InstancedMesh, ...extra: THREE.InstancedBufferAttribute[]) {
  const buffers = [mesh.instanceMatrix, ...extra];
  const ranges = buffers.map(() => ({ start: 0, count: 0 }));
  return (count: number) => {
    mesh.count = count;
    mesh.visible = count > 0;
    if (!count) return;
    for (let i = 0; i < buffers.length; i++) {
      const buffer = buffers[i], range = ranges[i];
      range.count = count * buffer.itemSize;
      if (!buffer.updateRanges.length) buffer.updateRanges.push(range);
      buffer.needsUpdate = true;
    }
  };
}

/** Instanced model: a neutral part (vertex colors) and a team-tinted part. */
export class InstancedModel {
  neutral: THREE.InstancedMesh;
  team: THREE.InstancedMesh;
  count = 0;
  private upload: (count: number) => void;
  constructor(neutralGeo: THREE.BufferGeometry, teamGeo: THREE.BufferGeometry, parent: THREE.Object3D, cap = CAP) {
    this.neutral = new THREE.InstancedMesh(neutralGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), cap);
    this.team = new THREE.InstancedMesh(teamGeo, new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true }), cap);
    // Both parts always move together, so they can share a single GPU transform buffer.
    this.team.instanceMatrix = this.neutral.instanceMatrix;
    // Allocate per-instance colors up front so the shader includes them.
    this.team.setColorAt(0, new THREE.Color('#ffffff'));
    this.upload = instanceUpdates(this.team, this.team.instanceColor!);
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
    if (this.count >= this.neutral.instanceMatrix.count) return;
    const i = this.count++;
    this.neutral.setMatrixAt(i, mat);
    this.team.setColorAt(i, color);
  }
  end() {
    this.upload(this.count);
    this.neutral.count = this.count;
    this.neutral.visible = this.team.visible;
  }
}

/** Roof prism: a 4-sided cone stretched to a rectangle. */
export const roof = (w: number, h: number, d: number, x: number, y: number, z: number) =>
  new THREE.ConeGeometry(Math.SQRT1_2, h, 4).rotateY(Math.PI / 4).scale(w, 1, d).translate(x, y + h / 2, z);

/** Gable roof (ridge along x): a triangular prism. */
export const gable = (w: number, h: number, d: number, x: number, y: number, z: number) =>
  new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, 1, 3).rotateZ(Math.PI / 2).rotateX(Math.PI).scale(w, h * 1.4, d * 0.82).translate(x, y + h * 0.35, z);

export const nonIdx = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);

export const model = (neutral: THREE.BufferGeometry[], team: THREE.BufferGeometry[], parent: THREE.Object3D, cap = CAP) =>
  new InstancedModel(mergeGeometries(neutral.map(nonIdx))!, mergeGeometries(team.map(nonIdx))!, parent, cap);

/** A small team pennant on a pole. */
export function pennant(n: THREE.BufferGeometry[], team: THREE.BufferGeometry[], x: number, z: number, h: number, base = 0) {
  n.push(part(new THREE.CylinderGeometry(0.025, 0.025, h, 4).translate(x, base + h / 2, z), DARK_WOOD));
  team.push(new THREE.BoxGeometry(0.32, 0.2, 0.02).translate(x + 0.17, base + h - 0.12, z));
}
