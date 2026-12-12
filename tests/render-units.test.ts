import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CAP } from '../src/render/kit';
import { PoseAtlas, PoseBatch } from '../src/render/poses';
import { transport } from '../src/render/vehicles';

function frame(x: number) {
  const neutral = new THREE.PlaneGeometry(0.45, 0.8, 42, 32).translate(x, 0, 0);
  const team = new THREE.BoxGeometry(0.1, 0.2, 0.1).translate(x, 0, 0);
  return { neutral, team };
}

describe('animated unit batches', () => {
  it('keeps vertex and cloth identities across texture rows and detail levels', () => {
    const atlas = new PoseAtlas([[frame(0)], [frame(1), frame(2)]]);
    expect(atlas.offsets).toEqual([0, 1]);
    expect(atlas.rows).toBe(2);
    const { position, cloth } = atlas.geometry.attributes;
    const pixels = atlas.texture.image.data!;
    const stride = atlas.texture.image.width * atlas.rows;
    for (const i of [0, 1023, 1024, position.count - 1]) {
      const x = THREE.DataUtils.fromHalfFloat(pixels[4 * (2 * stride + i)]);
      expect(x).toBeCloseTo(position.getX(i) + 2, 2);
    }
    expect(cloth.getX(0)).toBe(0);
    expect(cloth.getX(position.count - 1)).toBe(1);
    expect(atlas.distant.count).toBeLessThan(atlas.geometry.index!.count);
    expect(atlas.distant.count % 3).toBe(0);
    expect(Math.max(...atlas.distant.array)).toBeLessThan(position.count);
  });

  it('blends independent strides in two draws and resets both without stale instances', () => {
    const root = new THREE.Group();
    const atlas = new PoseAtlas([[frame(0)], [frame(1), frame(2)]]);
    const batch = new PoseBatch(root, atlas);
    const matrix = new THREE.Matrix4(), color = new THREE.Color();
    batch.begin();
    batch.push(matrix, color, 1, 1, 0, 0.25, 2.5, false);
    batch.push(matrix, color, 0, 0, 0, 0, 1.5, false);
    for (let i = 0; i <= CAP; i++) batch.push(matrix, color, 1, 0, 1, 0.5, 1.5, true);
    batch.end();
    const [near, far] = root.children as THREE.InstancedMesh[];
    expect(near.count).toBe(2);
    expect(far.count).toBe(CAP);
    expect(Array.from(near.geometry.attributes.stride.array.slice(0, 8))).toEqual([4, 2, 0.25, 2.5, 0, 0, 0, 1.5]);
    expect(near.instanceMatrix.updateRanges[0].count).toBe(32);
    expect(near.castShadow).toBe(true);
    expect(far.castShadow).toBe(false);
    batch.begin();
    batch.end();
    expect(root.children.some(m => m.visible)).toBe(false);
  });
});

it.each(['wagon', 'truck', 'scout', 'car'] as const)('keeps %s wheel pivots aligned in the body draw', kind => {
  const root = new THREE.Group();
  const vehicle = transport(root, kind);
  const { hub, position, roll } = vehicle.neutral.geometry.attributes;
  expect(root.children).toHaveLength(2);
  expect(hub.count).toBe(position.count);
  expect(roll.count).toBe(CAP);
  const axles = new Set<number>();
  for (let i = 0; i < hub.count; i++) if (hub.getX(i)) axles.add(hub.getY(i));
  expect(axles.size).toBe(kind === 'truck' ? 3 : 2);
  expect(vehicle.neutral.customDepthMaterial).toBeDefined();
});
