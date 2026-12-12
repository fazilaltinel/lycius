import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import { BorderLayer } from '../src/render/borders';
import { buildTerrain, flattenUnder, WATER_Y } from '../src/render/terrain';
import { MapData } from '../src/sim/mapgen';
import { SEA_LEVEL, Terrain } from '../src/data/terrain';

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
