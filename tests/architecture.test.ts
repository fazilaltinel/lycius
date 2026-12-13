import { describe, expect, it } from 'vitest';
import { BoxGeometry, Color, Group, InstancedMesh, Matrix4 } from 'three';
import { AGES } from '../src/data/ages';
import { ENTITY_DEFS, EntityKind as E } from '../src/data/entities';
import { Architecture } from '../src/render/architecture';
import { InstancedModel } from '../src/render/kit';
import { FogLayer } from '../src/render/fog';

const kinds = [E.City, E.Farm, E.WoodCamp, E.Mine, E.Library, E.Market, E.Barracks,
  E.Stable, E.SiegeWorks, E.Dock, E.Factory, E.Airbase];
const matrix = new Matrix4();
const tint = new Color('red');

describe('age architecture', () => {
  it('shares national capital geometry only within a tradition', () => {
    const group = new Group();
    const models = new Architecture(group, new FogLayer(4));
    for (let region = 1; region <= 6; region++) {
      for (let i = 0; i < 2; i++) models.push(E.City, 2, matrix, tint, 2, false, 1000, false, region);
    }
    const cities = group.children as InstancedMesh[];
    expect(cities).toHaveLength(6);
    expect(new Set(cities.map(c => c.geometry)).size).toBe(6);
    for (const city of cities) {
      expect(city.count).toBe(2);
      expect(city.geometry.index!.count / 3).toBeLessThan(3500);
      expect(city.geometry.attributes.position.array.every(Number.isFinite)).toBe(true);
    }
  });

  it('keeps the meshes finite, inside their lots and within triangle budgets', () => {
    for (const kind of kinds) {
      const group = new Group();
      const buildings = new Architecture(group, new FogLayer(4));
      const def = ENTITY_DEFS[kind];
      const shapes: ArrayLike<number>[] = [];
      for (const { id, name } of AGES) {
        const label = def.name + ' in the ' + name;
        expect(buildings.push(kind, id, matrix, tint), label).toBe(true);
        const mesh = group.children[id] as InstancedMesh;
        const g = mesh.geometry;
        for (const a of Object.values(g.attributes)) expect(a.array.every(Number.isFinite), label).toBe(true);
        expect(g.index!.count / 3, label).toBeLessThan(kind === E.City ? 3500 : 1500);
        const finish = g.getAttribute('finish');
        expect(finish.array.some((v, i) => i % 4 === 3 && v === 1), label).toBe(true);
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        const edge = def.footprint / 2;
        expect(Math.max(-min.x, max.x, max.z), label).toBeLessThanOrEqual(edge);
        // The pier intentionally projects out from the shore.
        expect(-min.z, label).toBeLessThanOrEqual(kind === E.Dock ? 2.5 : edge);
        if (id >= (def.minAge ?? 0)) {
          const positions = g.attributes.position.array;
          const duplicate = shapes.some(a => a.length === positions.length && positions.every((x, i) => x === a[i]));
          expect(duplicate, label).toBe(false);
          shapes.push(positions);
        }
      }
    }
  });

  it('keeps every wonder inside its lot and preserves its original style across ages', () => {
    for (const def of Object.values(ENTITY_DEFS).filter(d => d.wonder)) {
      const group = new Group();
      const buildings = new Architecture(group, new FogLayer(4));
      buildings.push(def.kind, def.minAge!, matrix, tint);
      buildings.push(def.kind, 7, matrix, tint);
      expect(group.children).toHaveLength(1);
      const g = (group.children[0] as InstancedMesh).geometry;
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(Math.max(-min.x, -min.z, max.x, max.z), def.name).toBeLessThanOrEqual(2);
      expect(g.index!.count / 3).toBeLessThan(3500);
    }
  });

  it('switches stage, damage, capital and distance without duplicating a completed model', () => {
    const group = new Group();
    const buildings = new Architecture(group, new FogLayer(4));
    const city = (variant: number, far = false, progress = 1000, damaged = false) => {
      buildings.begin();
      buildings.push(E.City, 3, matrix, tint, variant, far, progress, damaged);
      buildings.end();
      return (group.children.find(m => m.visible) as InstancedMesh).geometry;
    };
    const complete = city(0);
    expect(city(1)).not.toBe(complete);
    expect(city(2)).not.toBe(complete);
    expect(city(0, true).index!.count).toBeLessThan(complete.index!.count);
    expect(city(0, false, 80)).not.toBe(city(0, false, 780));
    expect(city(0, false, 1000, true)).not.toBe(complete);
    expect(city(0)).toBe(complete);
  });

  it('reuses unchanged buffers and refreshes construction and owner colours independently', () => {
    const group = new Group();
    const buildings = new Architecture(group, new FogLayer(4));
    const render = (progress: number, color: Color) => {
      buildings.begin();
      buildings.push(E.City, 2, new Matrix4().makeScale(1, progress, 1), color);
      buildings.end();
      const mesh = group.children[0] as InstancedMesh;
      return [mesh.instanceMatrix.version, mesh.instanceColor!.version];
    };
    const green = new Color(0.2, 0.6, 0.1);
    const [positions, colors] = render(0.7, green);
    expect(render(0.7, green)).toEqual([positions, colors]);
    expect(render(1, green)).toEqual([positions + 1, colors]);
    expect(render(1, tint)).toEqual([positions + 1, colors + 1]);
  });

  it('batches players together and hides empty batches after an age change', () => {
    const group = new Group();
    const buildings = new Architecture(group, new FogLayer(4));
    buildings.begin();
    buildings.push(E.City, 0, matrix, tint);
    buildings.push(E.City, 0, matrix, new Color('blue'));
    buildings.end();
    expect(group.children).toHaveLength(1);
    const original = group.children[0] as InstancedMesh;
    expect(original.count).toBe(2);
    const color = new Color();
    original.getColorAt(1, color);
    expect(color).toEqual(new Color('blue'));

    buildings.begin();
    buildings.push(E.City, 1, matrix, tint);
    buildings.end();
    expect(original.visible).toBe(false);
    expect(group.children[1].visible).toBe(true);
    expect(buildings.push(E.Pyramids, 1, matrix, tint)).toBe(true);
  });
});

it('shares transforms for two-part models and only uploads the active instances', () => {
  const model = new InstancedModel(new BoxGeometry(), new BoxGeometry(), new Group(), 4);
  model.begin();
  model.end();
  expect(model.neutral.visible).toBe(false);
  model.begin();
  model.push(new Matrix4().makeTranslation(1, 2, 3), tint);
  model.end();
  expect(model.team.visible).toBe(true);
  expect(model.team.instanceMatrix).toBe(model.neutral.instanceMatrix);
  expect(model.team.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
  expect(model.team.instanceColor?.updateRanges).toEqual([{ start: 0, count: 3 }]);
});
