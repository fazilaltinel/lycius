import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Mesh, PerspectiveCamera } from 'three';
import { BorderLayer } from '../src/render/borders';
import { buildTerrain, flattenUnder, WATER_Y } from '../src/render/terrain';
import { MapData } from '../src/sim/mapgen';
import { DepositKind, SEA_LEVEL, Terrain } from '../src/data/terrain';

function coast(): MapData {
  const height = new Uint8Array(16).fill(SEA_LEVEL + 3);
  height.fill(SEA_LEVEL - 14, 0, 8);
  const terrain = new Uint8Array(16).fill(Terrain.Grass);
  terrain.fill(Terrain.DeepWater, 0, 8);
  return {
    size: 4, seed: 1, climate: 'temperate', type: 'cyclades', height,
    terrain, forest: new Uint8Array(16), starts: [], deposits: [],
  };
}

describe('landscape rendering', () => {
  it('keeps the animated surface below fishing markers even after a shore is levelled', () => {
    const map = coast();
    const { ground, water } = buildTerrain(map);
    flattenUnder(ground, map, 1, 1, 2, 2);
    for (const t of [0, 1.25, 3, 7, 12]) {
      water.update(t);
      expect(water.mesh.position.y).toBeLessThan(WATER_Y + 0.01);
    }
  });

  it('keeps both sides of a stepped frontier above water without modifying tile ownership', () => {
    const layer = new BorderLayer(coast(), () => {});
    const owner = Int8Array.of(0, 0, 1, 1, 0, 1, 1, 1, 0, 0, 1, 0, -1, 0, 0, 1);
    const original = owner.slice();
    layer.set(owner);
    expect(owner).toEqual(original);
    const mesh = layer.group.children[0] as Mesh;
    const { position, color } = mesh.geometry.attributes;
    const nations = new Set<number>();
    for (let i = 0; i < position.count; i++) {
      expect(position.getY(i)).toBeGreaterThan(WATER_Y);
      expect(Number.isFinite(position.getX(i) + position.getZ(i))).toBe(true);
      if (color.getW(i) === 1) nations.add(color.getX(i));
    }
    expect(nations.size).toBe(2);
  });
});

describe('natural features', () => {
  it('keeps every timber tile identifiable and clears matching shadows in only the active scene', () => {
    const map = coast();
    map.forest[13] = 1;
    const a = buildTerrain(map), b = buildTerrain(map);
    const trees = (scene: typeof a) => scene.group.getObjectByName('Woodland')!.children as InstancedMesh[];
    const first = trees(a), second = trees(b);
    expect(first.length).toBe(2);
    expect(first[0].name).toBe('Crown shadows');
    expect(first[0].count).toBe(first[1].count);
    expect(first[1].count).toBeGreaterThanOrEqual(1);
    expect(first[1].geometry).toBe(second[1].geometry);
    expect(first[1].instanceMatrix.array).toEqual(second[1].instanceMatrix.array);
    const m = new Matrix4();
    a.clearing.clear(1, 3, 1, 3);
    for (const batch of first) for (let i = 0; i < batch.count; i++) {
      batch.getMatrixAt(i, m);
      expect(m.determinant()).toBe(0);
    }
    for (const batch of second) {
      batch.getMatrixAt(0, m);
      expect(m.determinant()).toBeGreaterThan(0);
    }
    expect(map.forest[13]).toBe(1);
  });

  it('bounds the geometry and batch count of a dense grove in every climate', () => {
    for (const climate of ['temperate', 'steppe', 'forest', 'snow', 'arid'] as const) {
      const size = 16, n = size * size;
      const map = { ...coast(), size, climate, forest: new Uint8Array(n).fill(1),
        height: new Uint8Array(n).fill(70), terrain: new Uint8Array(n).fill(Terrain.Grass) };
      const { group, trees } = buildTerrain(map);
      const batches = group.getObjectByName('Woodland')!.children as InstancedMesh[];
      expect(batches.length).toBeLessThanOrEqual(6);
      let count = 0;
      for (const batch of batches) {
        if (batch.castShadow) continue;
        count += batch.count;
        expect(batch.geometry.index!.count / 3).toBeLessThan(550);
        expect(batch.instanceMatrix.array.every(Number.isFinite)).toBe(true);
        for (const a of Object.values(batch.geometry.attributes)) expect(a.array.every(Number.isFinite)).toBe(true);
      }
      const near = batches.map(batch => batch.geometry);
      const camera = new PerspectiveCamera();
      camera.position.set(8, 100, 8);
      trees.update(camera, 0);
      for (const [i, batch] of batches.entries()) {
        if (!batch.castShadow) expect(batch.geometry.index!.count).toBeLessThan(near[i].index!.count / 2);
      }
      camera.position.set(8, 16, 8);
      trees.update(camera, 1);
      batches.forEach((batch, i) => expect(batch.geometry).toBe(near[i]));
      expect(count).toBeGreaterThanOrEqual(n);
      expect(count).toBeLessThanOrEqual(n + 4 * size);
    }
  });

  it('keeps ridges on mountain tiles and ore and ford markers on their original sites', () => {
    const map = coast();
    map.terrain[2] = Terrain.Ford;
    map.terrain[12] = Terrain.Mountain;
    map.deposits.push({ kind: DepositKind.Ore, x: 3, y: 3 });
    const original = structuredClone(map);
    const { group } = buildTerrain(map);
    expect(map).toEqual(original);
    const m = new Matrix4();
    for (const [name, x, z] of [['Ridges', 0, 3], ['Ore', 3, 3], ['Ford stones', 2, 0]] as const) {
      const batch = group.getObjectByName(name) as InstancedMesh;
      expect(batch.count).toBeGreaterThan(0);
      batch.getMatrixAt(0, m);
      expect(Math.floor(m.elements[12])).toBe(x);
      expect(Math.floor(m.elements[14])).toBe(z);
      expect(m.determinant()).toBeGreaterThan(0);
    }
  });
});
