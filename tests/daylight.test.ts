import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { DAYLIGHT, Daylight } from '../src/render/daylight';
import { TravelTrails } from '../src/render/trails';
import { CAP } from '../src/render/kit';
import { detailTile } from '../src/render/surfaces';
import type { Climate } from '../src/data/terrain';

describe('daylight', () => {
  it.each(Object.keys(DAYLIGHT) as Climate[])('keeps the focal plane clear at every zoom in %s', climate => {
    const light = new Daylight(climate);
    const camera = new THREE.PerspectiveCamera(34, 16 / 9);
    const target = new THREE.Vector3(10, 4, 15);
    let lastRadius = 0;
    for (const distance of [12, 42, 95]) {
      camera.position.copy(target).addScaledVector(new THREE.Vector3(0, 0.8, 0.6), distance);
      light.update(camera, target, 8);
      expect(light.sun.target.position.distanceTo(target)).toBeLessThan(0.08);
      expect(light.sun.shadow.camera.right).toBeGreaterThan(lastRadius);
      lastRadius = light.sun.shadow.camera.right;
      const t = (distance - light.haze.near) / (light.haze.far - light.haze.near);
      expect(t * t * (3 - 2 * t)).toBeLessThan(0.025);
    }
    expect(light.clouds.z).toBeGreaterThan(0);
    light.sun.castShadow = false;
    light.update(camera, target, 9);
    expect(light.clouds.z).toBe(0);
  });

  it('locks a small horizontal camera movement to the same shadow texel', () => {
    const light = new Daylight('temperate');
    const camera = new THREE.PerspectiveCamera(34, 16 / 9);
    camera.position.set(0, 30, 28);
    const target = new THREE.Vector3();
    light.update(camera, target, 1);
    const shift = new THREE.Vector3(28, 0, 43).normalize().multiplyScalar(0.001);
    camera.position.add(shift);
    target.add(shift);
    light.update(camera, target, 1);
    expect(light.sun.target.position.length()).toBeLessThan(1e-6);
    expect(target.length()).toBeCloseTo(0.001);
  });

  it('uses the existing mipmapped detail texture for cloud cover', () => {
    const tile = detailTile();
    expect(detailTile()).toBe(tile);
    expect(tile.generateMipmaps).toBe(true);
    const bytes = tile.image.data!;
    expect(bytes.some((v, i) => i % 4 === 3 && v < 75)).toBe(true);
    expect(bytes.some((v, i) => i % 4 === 3 && v > 195)).toBe(true);
  });
});

it('batches dust and wakes behind the moving model and clears the pool between frames', () => {
  const parent = new THREE.Group();
  const trails = new TravelTrails(parent, 'steppe');
  trails.begin(1000);
  trails.push(1, 2, 3, 0, 0.5, false, 0, 1);
  trails.push(1, 2, 3, 0, 0.5, false, 1, 2);
  trails.push(5, 3, 8, Math.PI / 2, 0.7, true, 1, 3);
  trails.end();
  expect(parent.children).toHaveLength(1);
  const mesh = parent.children[0] as THREE.InstancedMesh;
  expect(mesh.count).toBe(2);
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  expect(matrix.elements[14]).toBeGreaterThan(3);
  mesh.getMatrixAt(1, matrix);
  expect(matrix.elements[12]).toBeGreaterThan(5);
  expect(mesh.geometry.attributes.trail.getX(1)).toBe(1);
  for (let i = 0; i < CAP; i++) trails.push(1, 2, 3, 0, 0.5, false, 1, i);
  expect(mesh.count).toBe(CAP);
  trails.begin(2000);
  trails.end();
  expect(mesh.visible).toBe(false);
});
