import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EntityKind as K } from '../src/data/entities';
import { Effects } from '../src/render/effects';
import { EntityRenderer } from '../src/render/entities';
import { FogLayer } from '../src/render/fog';
import { Particles, Shape } from '../src/render/particles';
import { WATER_Y } from '../src/render/terrain';
import type { MapData } from '../src/sim/mapgen';

function setup(height = 82) {
  const map = { size: 16, climate: 'temperate', height: new Uint8Array(256).fill(height) } as MapData;
  const fog = new FogLayer(16);
  fog.enabled = false;
  const entities = new EntityRenderer(map, fog);
  const effects = new Effects(map, entities);
  const layer = (name: string) => (effects.group.getObjectByName(name) as THREE.Mesh<THREE.InstancedBufferGeometry>).geometry;
  return { entities, effects, layer, map };
}

function snapshot(kind: number, gen = 1) {
  return new Int32Array([1, kind, 0, 8 * 256, 8 * 256, 500, 1000, 0, 0, 500, 0, gen]);
}

describe('battlefield rendering', () => {
  it('reuses expired slots while preserving live order and delaying secondary bursts', () => {
    const group = new THREE.Group();
    const pool = new Particles(group, 'Smoke', 3, 1);
    const g = (group.children[0] as THREE.Mesh<THREE.InstancedBufferGeometry>).geometry;
    const first = pool.emit(Shape.Smoke, 1, 0, 0, '#ffffff', 1, 2, .2, 1);
    pool.emit(Shape.Smoke, 2, 0, 0, '#ffffff', 1, 2, 1, 1, .4);
    pool.emit(Shape.Smoke, 3, 0, 0, '#ffffff', 1, 2, 1, 1);
    expect(pool.full).toBe(true);
    pool.update(.3);
    expect(g.instanceCount).toBe(1);
    expect(g.attributes.placement.getX(0)).toBeGreaterThanOrEqual(3);
    expect(pool.emit(Shape.Fire, 4, 0, 0, '#ffffff', 1, 2, 1, 1)).toBe(first);
    pool.update(.15);
    expect(g.instanceCount).toBe(3);
    expect([0, 1, 2].map(i => Math.floor(g.attributes.placement.getX(i)))).toEqual([2, 3, 4]);
    pool.update(2);
    expect(group.children[0].visible).toBe(false);
  });

  it('keeps a dense barrage within five visible batches and clears them all', () => {
    const { effects, layer, map } = setup();
    for (let i = 0; i < 250; i++) effects.explosion(6, 7, 1.2);
    effects.update(.15);
    expect(effects.group.children.filter(m => m.visible)).toHaveLength(5);
    for (const name of ['Ground marks', 'Smoke', 'Flames', 'Sparks']) {
      const g = layer(name);
      expect(g.instanceCount).toBeGreaterThan(0);
      expect(g.instanceCount).toBeLessThanOrEqual(g.attributes.placement.count);
      expect(g.attributes.placement.array.every(Number.isFinite)).toBe(true);
    }
    expect(layer('Ground marks').attributes.params.getZ(0)).toBe(Shape.Scorch);
    effects.update(16);
    expect(effects.group.children.some(m => m.visible)).toBe(false);
    expect(map.height.every(v => v === 82)).toBe(true);
  });

  it('clears the battle at a camera cut without firing delayed impacts in the town', () => {
    const { effects, entities, layer } = setup();
    entities.applySnapshot(snapshot(K.Citizen), 1, 0);
    let impacts = 0;
    effects.onImpact = () => { impacts++; };
    effects.explosion(6, 7);
    effects.shot('shell', 'cannon', 3, 2, 2, 1, 8, 100);
    effects.update(.1);
    expect(layer('Smoke').instanceCount).toBeGreaterThan(0);
    effects.clearForCut();
    effects.update(1);
    expect(impacts).toBe(0);
    expect(effects.group.children.some(m => m.visible)).toBe(false);
    effects.plume(8, 5, 8, 'white', 1, 3);
    effects.update(.1);
    expect(layer('Smoke').instanceCount).toBe(1);
  });

  it('leaves only foam and spray on water', () => {
    const { effects, layer } = setup(50);
    effects.explosion(6, 6);
    effects.update(.4);
    const marks = layer('Ground marks');
    expect(marks.instanceCount).toBe(2);
    expect(marks.attributes.params.getZ(0)).toBe(Shape.Foam);
    expect(marks.attributes.placement.getY(0)).toBeGreaterThan(WATER_Y);
    expect(effects.group.getObjectByName('Rubble')!.visible).toBe(false);
    effects.update(3);
    expect(effects.group.children.some(m => m.visible)).toBe(false);
  });

  it('keeps an airborne burst at the last visible pose even after id reuse', () => {
    const { effects, entities, layer } = setup();
    entities.applySnapshot(snapshot(K.JetFighter), 1, 0);
    const plane = entities.ents.get(1)!;
    plane.seen = true;
    plane.airX = 9; plane.airY = 10; plane.airZ = 7;
    effects.shot('shell', 'rocket', 3, 2, 2, 1, 2, 100);
    entities.applySnapshot(snapshot(K.Citizen, 2), 1, 100);
    entities.ents.get(1)!.seen = true;
    effects.update(.21);
    expect(layer('Flames').attributes.placement.getY(0)).toBeGreaterThanOrEqual(10);
    expect(layer('Ground marks').instanceCount).toBe(0);
    expect(entities.destroyed(1, K.JetFighter)).toBe(plane);
    expect(entities.ents.get(1)?.kind).toBe(K.Citizen);
  });

  it.each([82, 50])('lands a visible aircraft wreck once on terrain of height %i', height => {
    const { entities, effects, layer } = setup(height);
    const camera = new THREE.OrthographicCamera(-12, 12, 12, -12, .1, 50);
    camera.position.set(8, 17, 17);
    camera.lookAt(8, 5, 8);
    entities.applySnapshot(snapshot(K.JetFighter), 1, 0);
    entities.update(100, 100, camera);
    const e = entities.ents.get(1)!;
    expect(e.airY).toBeGreaterThan(WATER_Y);
    entities.applySnapshot(new Int32Array(), 0, 110);
    effects.death(e.kind, e.x, e.z, e.id);
    expect(entities.ents.size).toBe(0);
    for (let i = 2; i <= 13; i++) {
      entities.update(100*i, 100, camera);
      effects.update(.1);
      if (i === 6) {
        expect(layer('Smoke').instanceCount).toBeGreaterThan(0);
        expect(layer('Ground marks').instanceCount).toBe(0);
      }
    }
    const marks = layer('Ground marks');
    expect(marks.instanceCount).toBe(1);
    expect(marks.attributes.params.getZ(0)).toBe(height === 50 ? Shape.Foam : Shape.Scorch);
    effects.update(20);
    entities.update(1500, 100, camera);
    effects.update(.1);
    expect(marks.instanceCount).toBe(0);
  });

  it('only retains a visible removed model for the matching death event', () => {
    const { entities } = setup();
    entities.applySnapshot(snapshot(K.Market), 1, 0);
    const market = entities.ents.get(1)!;
    market.seen = true;
    entities.selected.add(1);
    entities.applySnapshot(new Int32Array(), 0, 100);
    expect(entities.ents.has(1)).toBe(false);
    expect(entities.selected.has(1)).toBe(false);
    expect(entities.destroyed(1, K.Frigate)).toBeUndefined();
    expect(entities.destroyed(1, K.Market)).toBe(market);
    expect(entities.destroyed(1, K.Market)).toBeUndefined();
    entities.applySnapshot(snapshot(K.Frigate, 2), 1, 200);
    entities.applySnapshot(new Int32Array(), 0, 300);
    expect(entities.destroyed(1, K.Frigate)).toBeUndefined();
  });
});
