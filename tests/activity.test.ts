import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EntityKind as K } from '../src/data/entities';
import { Terrain } from '../src/data/terrain';
import { Activity, jobTool } from '../src/render/activity';
import { EntityRenderer } from '../src/render/entities';
import { FogLayer } from '../src/render/fog';
import { RoadLayer } from '../src/render/roads';
import type { MapData } from '../src/sim/mapgen';

function fixture() {
  const map: MapData = {
    size: 32, seed: 6, type: 'cyclades', climate: 'temperate', starts: [], deposits: [],
    height: new Uint8Array(1024).fill(74), forest: new Uint8Array(1024),
    terrain: new Uint8Array(1024).fill(Terrain.Grass),
  };
  const fog = new FogLayer(map.size);
  fog.enabled = false;
  const camera = new THREE.PerspectiveCamera(58, 1.8, .5, 250);
  camera.position.set(16, 18, 28);
  camera.lookAt(16, 4, 16);
  return { map, fog, camera };
}

function actor(id: number, kind: K, x: number, z: number, aux = 0, flags = 0) {
  return [id, kind, 0, x * 256, z * 256, 500, 1000, flags, aux, 500, 0, 1];
}

describe('settlement activity', () => {
  it('uses the same job site for the facing and prop, keeping hunt ids separate', () => {
    expect(jobTool(K.Farm, false)).toBe('rake');
    expect(jobTool(K.Mine, false)).toBe('pick');
    expect(jobTool(K.Mine, true)).toBe('mallet');
    const { map, fog, camera } = fixture();
    const actors = new EntityRenderer(map, fog, []);
    actors.applySnapshot(Int32Array.from([
      ...actor(1, K.Mine, 16, 16, 1),
      ...actor(2, K.Citizen, 17.2, 16, 1, 6),
      ...actor(3, K.Citizen, 14.8, 16, 1, 7),
    ]), 3, 0);
    actors.update(100, 100, camera);
    expect(actors.ents.get(2)!.heading).toBeCloseTo(Math.PI / 2);
    expect(actors.ents.get(3)!.heading).toBe(0);
    expect(actors.ents.size).toBe(3);
  });

  it('keeps farm workers clear of the barn and aims woodcutters at the adjacent forest', () => {
    const { map, fog, camera } = fixture();
    map.forest[16 * 32 + 19] = 1;
    const actors = new EntityRenderer(map, fog, []);
    const work = Int32Array.from([
      ...actor(1, K.Farm, 13.5, 16.5, 1), ...actor(2, K.WoodCamp, 17, 16, 1),
      ...actor(3, K.Citizen, 12.8, 15.8, 1, 6), ...actor(4, K.Citizen, 18.5, 16.5, 2, 6),
    ]);
    for (let i = 0; i < 6; i++) {
      actors.applySnapshot(work, 4, i * 100);
      actors.update(i * 100 + 100, 100, camera);
      const farmer = actors.ents.get(3)!;
      expect(farmer.rz).toBeCloseTo(16.47);
      expect(farmer.pz).toBeCloseTo(farmer.z);
      expect(farmer.fy).toBe(Math.trunc(15.8 * 256));
      expect(actors.ents.get(4)!.heading).toBeLessThan(0);
    }
  });

  it('clears unstaffed sites, finished queues and hidden or distant production', () => {
    const { map, fog, camera } = fixture();
    const actors = new EntityRenderer(map, fog, []);
    const snapshot = (workers: number) => actors.applySnapshot(Int32Array.from([
      ...actor(0, K.Mine, 14, 16, workers), ...actor(1, K.Factory, 18.5, 16.5),
    ]), 2, 0);
    const mesh = (name: string) => actors.group.getObjectByName(name) as THREE.InstancedMesh;
    snapshot(1);
    actors.ents.get(1)!.production = 0;
    actors.update(100, 100, camera);
    expect(mesh('cart').count).toBe(1);
    expect(mesh('crate').count).toBe(1);
    const before = mesh('crate').instanceMatrix.array[14];
    actors.ents.get(1)!.production = 700;
    actors.update(200, 100, camera);
    expect(mesh('crate').instanceMatrix.array[14]).toBeGreaterThan(before);
    snapshot(0);
    actors.update(300, 100, camera);
    expect(mesh('cart').visible).toBe(false);
    expect(mesh('crate').visible).toBe(false);
    snapshot(1);
    fog.enabled = true;
    actors.update(400, 100, camera);
    expect(mesh('cart').visible).toBe(false);
    fog.enabled = false;
    camera.position.y = 90;
    camera.lookAt(16, 4, 16);
    actors.update(500, 100, camera);
    expect(mesh('cart').visible).toBe(false);
  });

  it('keeps footpaths outside the plaza and rebuilds them on plot changes', () => {
    const { map, fog } = fixture();
    const roads = new RoadLayer(map, () => {});
    const actors = new EntityRenderer(map, fog, roads.streets);
    const city = actor(1, K.City, 9, 16);
    actors.applySnapshot(Int32Array.from([...city, ...actor(2, K.Farm, 21.5, 16.5)]), 2, 0);
    roads.update(actors.buildings, [5]);
    expect(roads.streets.length).toBeGreaterThan(0);
    for (const s of roads.streets) {
      expect(s.width).toBeLessThan(.4);
      for (let d = 0; d < s.length; d += .1) {
        const x = s.x + s.dx * d;
        expect(x).toBeGreaterThan(11);
        expect(x).toBeLessThan(20);
      }
    }
    actors.applySnapshot(Int32Array.from(city), 1, 100);
    roads.update(actors.buildings, [5]);
    expect(roads.streets).toHaveLength(0);
    expect(roads.group.children).toHaveLength(0);
  });

  it('keeps a clear street limited to roadside planting', () => {
    const { map, fog, camera } = fixture();
    const group = new THREE.Group();
    const activity = new Activity(group, map, fog);
    const street = { x: 10, z: 16, dx: 1, dz: 0, length: 8, width: .5 };
    const view = new THREE.Frustum();
    for (const now of [0, 3000, 8000]) {
      activity.begin(now);
      activity.end(camera, view, [street]);
      const visible = group.children.filter(m => m.visible);
      expect(visible).toHaveLength(1);
      expect(['verge', 'hedge']).toContain(visible[0].name);
    }
  });

  it('caps prop and flock batches and hides wildlife and leaves in fog', () => {
    const { map, fog, camera } = fixture();
    map.terrain.fill(Terrain.Beach);
    map.forest.fill(1, 0, 512);
    const group = new THREE.Group();
    const activity = new Activity(group, map, fog);
    const view = new THREE.Frustum();
    const finish = () => activity.end(camera, view, []);
    const batch = (name: string) => group.getObjectByName(name) as THREE.InstancedMesh;
    activity.begin(1000);
    for (let i = 0; i < 600; i++) activity.work('rake', .1, .1, i);
    finish();
    for (const name of ['rake', 'fleck', 'bird']) {
      const m = batch(name);
      expect(m.count).toBe(m.instanceMatrix.count);
      expect(m.instanceMatrix.array.every(Number.isFinite)).toBe(true);
    }
    activity.begin(2000);
    finish();
    expect(batch('rake').visible).toBe(false);
    expect(batch('fleck').count).toBeGreaterThan(0);
    fog.enabled = true;
    activity.begin(3000);
    finish();
    expect(batch('bird').visible).toBe(false);
    expect(batch('fleck').visible).toBe(false);
  });
});
