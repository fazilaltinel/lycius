import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gait, MotionState, Pose, transition } from '../src/render/gait';
import { HealthLines, HealthRings } from '../src/render/healthbars';
import { RtsCamera } from '../src/render/camera';
import { CAP } from '../src/render/kit';
import { PoseAtlas, PoseBatch } from '../src/render/poses';
import { transport } from '../src/render/vehicles';

function frame(x: number) {
  const neutral = new THREE.PlaneGeometry(0.45, 0.8, 42, 32).translate(x, 0, 0);
  const team = new THREE.BoxGeometry(0.1, 0.2, 0.1).translate(x, 0, 0);
  return { neutral, team };
}

describe('ground movement', () => {
  it('keeps footfalls at the same distance across frame rates', () => {
    const travel = (fps: number) => {
      const state: MotionState = { pose: Pose.Walk };
      for (let i = 0; i < fps; i++) gait(state, false, true, 1.3 / fps, 1.3, 1000 / fps, false, false);
      return state.cycle;
    };
    expect(travel(30)).toBeCloseTo(1.3 / .91 - 1);
    expect(travel(120)).toBeCloseTo(travel(30)!);
  });

  it('uses separate mounted gaits and avoids flicker at the running threshold', () => {
    const state: MotionState = {};
    const step = (pace: number, mounted = false) => {
      state.pace = pace;
      state.pose = gait(state, mounted, true, .05, pace, 16, false, false);
      return state.pose;
    };
    expect(step(2)).toBe(Pose.Walk);
    expect(step(2.5)).toBe(Pose.Run);
    expect(step(2)).toBe(Pose.Run);
    expect(step(1.4)).toBe(Pose.Walk);
    expect(step(2.5, true)).toBe(Pose.Walk);
    expect(step(4, true)).toBe(Pose.Run);
    expect(gait(state, true, true, .05, 4, 16, true, false)).toBe(Pose.Attack);
    expect(gait(state, false, false, 0, 0, 16, false, true)).toBe(Pose.Work);
    expect(gait(state, false, false, 0, 0, 16, false, false)).toBe(Pose.Idle);
    expect(state.pace).toBe(0);
  });

  it('holds the outgoing frame during a change and releases it on completion', () => {
    const state: MotionState = {};
    expect(transition(state, Pose.Walk, .75, 0)).toBe(0);
    expect(transition(state, Pose.Run, .76, 10)).toBe(1);
    expect(transition(state, Pose.Run, .85, 79)).toBeCloseTo(.5);
    expect(state.fromPhase).toBe(.75);
    expect(transition(state, Pose.Run, .95, 148)).toBe(0);
    expect(state.fromPose).toBeUndefined();
    expect(transition(state, Pose.Attack, .01, 160)).toBe(1);
    expect(transition(state, Pose.Attack, .2, 232)).toBe(0);
  });
});

describe('animated unit batches', () => {
  it('keeps metal highlights on close models and drops small trim in the distance', () => {
    const neutral = new THREE.PlaneGeometry();
    const team = new THREE.PlaneGeometry();
    neutral.setAttribute('surface', new THREE.Uint8BufferAttribute([1, 1, 1, 1], 1));
    team.setAttribute('surface', new THREE.Uint8BufferAttribute([2, 2, 2, 2], 1));
    const atlas = new PoseAtlas([[{ neutral, team }]]);
    expect(atlas.geometry.index!.count).toBe(12);
    expect(atlas.distant.count).toBe(6);
    expect(Array.from(atlas.geometry.attributes.polish.array)).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
    for (const i of atlas.distant.array) expect(atlas.geometry.attributes.cloth.getX(i)).toBe(0);
  });

  it('uses the previous clip rows only during transitions, even when reusing a slot', () => {
    const root = new THREE.Group();
    const batch = new PoseBatch(root, new PoseAtlas([[frame(0)], [frame(1), frame(2)]]));
    const matrix = new THREE.Matrix4(), color = new THREE.Color();
    const previous = (root.children[0] as THREE.InstancedMesh).geometry.attributes.previousStride;
    batch.begin();
    batch.push(matrix, color, 0, 0, 0, 0, 1.5, false, new THREE.Vector4(1, 1.25, 0, .5));
    batch.end();
    expect(Array.from(previous.array.slice(0, 4))).toEqual([4, 2, .25, .5]);
    batch.begin();
    batch.push(matrix, color, 0, 0, 0, 0, 1.5, false);
    batch.end();
    expect(previous.getW(0)).toBe(0);
  });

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

describe('rendering budget', () => {
  it('limits health uploads to the visible prefix and skips empty frames', () => {
    const bars = new HealthLines(8), rings = new HealthRings(8);
    const matrix = new THREE.Matrix4(), color = new THREE.Color();
    bars.begin(100);
    rings.begin(100);
    for (let i = 0; i < 2; i++) {
      bars.push(i, matrix, 1, 1, 0, .5, 4, 1, color, .01);
      rings.push(matrix, .5, .6, color);
    }
    bars.end(() => true);
    rings.end();
    for (const { mesh } of [bars, rings]) {
      expect(mesh.count).toBe(2);
      expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 32 }]);
      for (const a of Object.values(mesh.geometry.attributes)) {
        if (a instanceof THREE.InstancedBufferAttribute) expect(a.updateRanges[0].count).toBe(2 * a.itemSize);
      }
      mesh.instanceMatrix.clearUpdateRanges();
    }
    bars.begin(120);
    rings.begin(120);
    bars.end(() => true);
    rings.end();
    for (const { mesh } of [bars, rings]) {
      expect(mesh.visible).toBe(false);
      expect(mesh.instanceMatrix.updateRanges).toHaveLength(0);
    }
    rings.begin(140);
    rings.push(matrix, 1, 1, color);
    rings.end();
    expect(rings.mesh.visible).toBe(true);
    expect(rings.mesh.instanceMatrix.updateRanges[0].count).toBe(16);
  });

  it('creates a cinematic camera without a document or player event handlers', () => {
    const camera = new RtsCamera(null, 128);
    camera.resize(1600, 900);
    expect(camera.cam.aspect).toBeCloseTo(16 / 9);
  });
});
