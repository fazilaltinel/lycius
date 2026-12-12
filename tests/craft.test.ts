import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { EntityKind as E, ENTITY_DEFS } from '../src/data/entities';
import { CraftBank } from '../src/render/craft';
import type { RenderEnt } from '../src/render/entities';
import { aircraftGeometry, arrangeAprons } from '../src/render/aircraft';
import { shipGeometry } from '../src/render/ships';
import { FogLayer } from '../src/render/fog';

const fleet = Object.values(ENTITY_DEFS).filter(d => !d.building && (d.air || d.naval));

describe('fleet and aircraft rendering', () => {
  it('keeps a distinct, bounded shape and owner marking for every craft', () => {
    expect(fleet).toHaveLength(17);
    const shapes = new Set<string>();
    for (const def of fleet) {
      const g = def.air ? aircraftGeometry(def.kind) : shipGeometry(def.kind);
      const { position, paint, motion } = g.attributes;
      expect(paint.count).toBe(position.count);
      expect(motion.count).toBe(position.count);
      expect(paint.array.some((v, i) => i % 4 === 3 && v < 0), def.name).toBe(true);
      for (const attr of Object.values(g.attributes)) expect(attr.array.every(Number.isFinite), def.name).toBe(true);
      expect(g.index!.count / 3, def.name).toBeLessThan(2100);
      expect(Math.max(...g.index!.array), def.name).toBeLessThan(position.count);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(Math.max(-min.x, max.x, -min.z, max.z), def.name).toBeLessThan(1.5);
      expect(max.y, def.name).toBeLessThan(2);
      if (def.naval) expect(min.y).toBeLessThan(0);
      shapes.add([position.count, min.x, min.z, max.y, max.z].join(','));
    }
    expect(shapes.size).toBe(fleet.length);
  });

  it('gives the sail, pennant, oars, propellers and both rotors independent motion tags', () => {
    const tags = (g: THREE.BufferGeometry) => {
      const a = g.attributes.motion;
      return new Set(Array.from({length: a.count}, (_, i) => a.getX(i)));
    };
    expect(tags(shipGeometry(E.Galley))).toEqual(new Set([0, 1, 2, 6]));
    expect(tags(aircraftGeometry(E.Biplane))).toEqual(new Set([0, 3]));
    expect(tags(aircraftGeometry(E.AttackHelicopter))).toEqual(new Set([0, 4, 5]));
  });

  it('shares immutable geometry across scenes with one draw per kind and separate instance data', () => {
    const group = new THREE.Group(), other = new THREE.Group();
    const bank = new CraftBank(group, new FogLayer(48), shipGeometry);
    const second = new CraftBank(other, new FogLayer(48), shipGeometry);
    const mat = new THREE.Matrix4(), tint = new THREE.Color();
    expect(group.children).toHaveLength(0);
    bank.begin();
    for (let i = 0; i < 48; i++) bank.push(E.Frigate,mat,tint,i,1);
    second.push(E.Frigate,mat,tint,99,0);
    bank.end();
    expect(group.children).toHaveLength(1);
    const first = group.children[0] as THREE.InstancedMesh;
    const next = other.children[0] as THREE.InstancedMesh;
    expect(first.count).toBe(48);
    expect(first.customDepthMaterial).toBeDefined();
    expect(first.geometry.attributes.position).toBe(next.geometry.attributes.position);
    expect(first.geometry.attributes.phase.getX(0)).toBe(0);
    expect(next.geometry.attributes.phase.getX(0)).toBe(99);
    expect(first.instanceMatrix.updateRanges[0].count).toBe(48 * 16);
    bank.begin();
    bank.end();
    expect(first.visible).toBe(false);
  });
});


it('keeps repeated parking bays clear of the hangar without changing the snapshot coordinates', () => {
  const base = { owner: 0, x: 12, z: 10 } as RenderEnt;
  const planes = Array.from({ length: 12 }, () => ({ owner: 0, x: 12, z: 9.6 } as RenderEnt));
  arrangeAprons([base], planes);
  for (const plane of planes) {
    expect([plane.x, plane.z]).toEqual([12, 9.6]);
    const scale = plane.parkScale!;
    expect(plane.parkZ! - .88 * scale).toBeGreaterThan(base.z);
    expect(plane.parkZ! + .74 * scale).toBeLessThan(base.z + 1.47);
    expect(Math.abs(plane.parkX! - base.x) + 1.22 * scale).toBeLessThan(1.47);
    for (const other of planes) {
      if (other === plane) continue;
      expect(Math.abs(other.parkX! - plane.parkX!) > 2.44 * scale ||
        Math.abs(other.parkZ! - plane.parkZ!) > 1.62 * scale).toBe(true);
    }
  }
  const original = planes.map(p => [p.parkX, p.parkZ]);
  arrangeAprons([base], planes.slice(1));
  expect(planes.slice(1).map(p => [p.parkX, p.parkZ])).toEqual(original.slice(1));
  const replacement = { owner: 0, x: 12, z: 9.6 } as RenderEnt;
  arrangeAprons([base], [replacement, ...planes.slice(1)]);
  expect([replacement.parkX, replacement.parkZ]).toEqual(original[0]);
});
