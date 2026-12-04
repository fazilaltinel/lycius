import * as THREE from 'three';
import { EntityKind } from '../data/entities';
import { fit, frame, has, put } from './assets';
import { DARK_WOOD, gable, InstancedModel, model, part, pennant, roof, WOOD } from './kit';

/**
 * Architecture changes with the owner's age, as in RoN: four eras of
 * building styles. Team colour lives on flags, banners and trim.
 *   era 0  Ancient–Classical       mud brick, thatch, palisades
 *   era 1  Medieval–Gunpowder      stone, crenellated walls, red tile
 *   era 2  Enlightenment–Industrial brick, slate, clock towers, chimneys
 *   era 3  Modern–Information      concrete, glass towers
 */
export const eraOf = (age: number) => Math.min(3, Math.floor(age / 2));

interface Palette { wall: string; wall2: string; roof: string; trim: string; ground: string }
const PAL: Palette[] = [
  { wall: '#c9a87c', wall2: '#a9875f', roof: '#c2a160', trim: '#7a5a3f', ground: '#b9a47f' },
  { wall: '#c0b7a5', wall2: '#9f9786', roof: '#a04c37', trim: '#5d4a3c', ground: '#a8a090' },
  { wall: '#a2614a', wall2: '#82503d', roof: '#545b66', trim: '#e2d8c6', ground: '#908c85' },
  { wall: '#cfccc3', wall2: '#8f979e', roof: '#62686e', trim: '#3c4044', ground: '#85847f' },
];
const GLASS = '#7b9bb5';
const TIMBER_WALL = '#ece2cd';

type G = THREE.BufferGeometry;

/** Stable pseudo-random in [0,1) for picking model variants. */
const H = (a: number, b = 0) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };

/**
 * A house built from the Kenney fantasy-town modular walls (timber in era 0,
 * plaster and stone in era 1) with a hip roof, w×h×d world units, door facing +z.
 * Returns false when the kit is not loaded.
 */
function ftHouse(n: G[], t: G[], era: number, w: number, h: number, d: number, x: number, z: number,
  o: { ry?: number; high?: boolean; seed?: number; banner?: boolean } = {}): boolean {
  if (!has('fantasy-town-kit/wall') || !has('fantasy-town-kit/roof-point')) return false;
  const nx = Math.max(1, Math.round(w / 0.6)), nz = Math.max(1, Math.round(d / 0.6));
  const ry = o.ry ?? 0;
  const P = frame(x, 0, z, 1, ry).multiply(new THREE.Matrix4().makeScale(w / nx, h, d / nz));
  const wood = era === 0;
  const seed = o.seed ?? x * 7 + z * 3;
  let k = 0;
  const pick = () => {
    const r = H(seed, k++);
    if (wood) return r < 0.55 ? 'wall-wood' : 'wall-wood-window-shutters';
    return r < 0.35 ? 'wall' : r < 0.75 ? 'wall-window-shutters' : 'wall-window-small';
  };
  const ex = (nx - 1) / 2, ez = (nz - 1) / 2;
  const door = Math.floor(nx / 2);
  for (let i = 0; i < nx; i++) {
    const cx = i - ex;
    const front = i === door ? (wood ? 'wall-wood-door' : 'wall-door') : pick();
    put(n, t, `fantasy-town-kit/${front}`, { x: cx, z: ez, ry: -Math.PI / 2, parent: P });
    put(n, t, `fantasy-town-kit/${pick()}`, { x: cx, z: -ez, ry: Math.PI / 2, parent: P });
    if (o.banner && i !== door && i === 0) put(n, t, 'fantasy-town-kit/banner-red', { x: cx, z: ez + 0.06, ry: -Math.PI / 2, parent: P });
  }
  for (let j = 0; j < nz; j++) {
    const cz = j - ez;
    put(n, t, `fantasy-town-kit/${pick()}`, { x: ex, z: cz, parent: P });
    put(n, t, `fantasy-town-kit/${pick()}`, { x: -ex, z: cz, ry: Math.PI, parent: P });
  }
  const rh = Math.min(w, d) * (o.high ? 0.8 : 0.5);
  fit(n, t, `fantasy-town-kit/${o.high ? 'roof-high-point' : 'roof-point'}`, x, z, w * 1.12, rh, d * 1.12, ry, h);
  if (era === 1 && H(seed, 99) < 0.4) put(n, t, 'fantasy-town-kit/chimney', { parent: frame(x, h, z, [w / nx, rh, d / nz], ry), x: -ex * 0.5 });
  return true;
}

/** A modern block from the Kenney commercial kit, scaled to the footprint. */
function cityBlock(n: G[], t: G[], w: number, h: number, d: number, x: number, z: number, seed: number, ry = 0): boolean {
  const key = `city-kit-commercial/building-${'abcdefgh'[Math.floor(H(seed, 5) * 8)]}`;
  return fit(n, t, key, x, z, w, h, d, ry);
}

/** Era-appropriate roof over a w×d block whose walls end at height y. */
function eraRoof(n: G[], era: number, w: number, d: number, x: number, y: number, z: number, h = 0.45) {
  const p = PAL[era];
  if (era === 3) {
    n.push(part(new THREE.BoxGeometry(w + 0.06, 0.08, d + 0.06).translate(x, y + 0.04, z), p.roof));
    n.push(part(new THREE.BoxGeometry(w * 0.3, 0.18, d * 0.3).translate(x + w * 0.2, y + 0.17, z - d * 0.15), '#8a9096')); // rooftop plant
  } else if (era === 0) {
    n.push(part(roof(w * 1.15, h * 1.1, d * 1.15, x, y, z), p.roof));
  } else {
    n.push(part(gable(w * 1.08, h, d * 1.12, x, y, z), p.roof));
  }
}

/** A plain block building with era walls and roof. */
function block(n: G[], era: number, w: number, h: number, d: number, x: number, z: number, wallColor?: string) {
  if (era <= 1 && ftHouse(n, [], era, w, h, d, x, z)) return;
  if (era === 3 && cityBlock(n, [], w, h * 1.2, d, x, z, x * 5 + z * 11 + w)) return;
  const p = PAL[era];
  const wall = wallColor ?? (era === 1 && w < 1.2 ? TIMBER_WALL : p.wall);
  n.push(part(new THREE.BoxGeometry(w, h, d).translate(x, h / 2, z), wall));
  if (era === 1 && wall === TIMBER_WALL) {
    // Half-timbering: dark beams.
    n.push(part(new THREE.BoxGeometry(w + 0.01, 0.05, d + 0.01).translate(x, h * 0.55, z), DARK_WOOD));
    for (const sx of [-1, 1]) n.push(part(new THREE.BoxGeometry(0.05, h, d + 0.01).translate(x + sx * (w / 2 - 0.03), h / 2, z), DARK_WOOD));
  }
  if (era === 2) n.push(part(new THREE.BoxGeometry(0.12, 0.35, 0.12).translate(x + w * 0.3, h + 0.35, z - d * 0.2), p.wall2)); // chimney
  if (era === 3) {
    for (let k = 1; k * 0.32 < h; k++) n.push(part(new THREE.BoxGeometry(w + 0.01, 0.06, d + 0.01).translate(x, k * 0.32, z), GLASS)); // window bands
  }
  eraRoof(n, era, w, d, x, h, z);
}

// ------------------------------------------------------------------ cities

function cityEra(parent: THREE.Object3D, era: number): InstancedModel {
  const p = PAL[era];
  const n: G[] = [];
  const t: G[] = [];
  n.push(part(new THREE.CylinderGeometry(2.6, 2.7, 0.06, 24).translate(0, 0.03, 0), p.ground));
  if (has('castle-kit/tower-square-base') && has('fantasy-town-kit/wall') && cityKit(n, t, era)) return model(n, t, parent, 256);
  if (era === 0) {
    // Hall of the chief, round huts and a wooden palisade.
    block(n, 0, 1.7, 0.85, 1.2, 0, -0.2);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const x = Math.cos(a) * 1.9, z = Math.sin(a) * 1.9;
      n.push(part(new THREE.CylinderGeometry(0.34, 0.38, 0.45, 9).translate(x, 0.22, z), i % 2 ? p.wall : p.wall2));
      n.push(part(new THREE.ConeGeometry(0.48, 0.42, 9).translate(x, 0.66, z), p.roof));
    }
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < 0.28) continue; // gate facing the camera
      n.push(part(new THREE.CylinderGeometry(0.07, 0.08, 0.75 + (i % 3) * 0.06, 5).translate(Math.cos(a) * 3.0, 0.38, Math.sin(a) * 3.0), WOOD));
    }
    pennant(n, t, -0.4, 0.55, 1.6);
    pennant(n, t, 0.6, 0.55, 1.4);
    t.push(new THREE.BoxGeometry(0.5, 0.35, 0.02).translate(0, 0.5, 0.41)); // banner on the hall
  } else if (era === 1) {
    // Castle keep with corner towers, crenellated walls and a gatehouse; town houses inside.
    n.push(part(new THREE.BoxGeometry(1.3, 1.5, 1.3).translate(0, 0.75, -0.3), p.wall));
    for (const [x, z] of [[-0.65, -0.95], [0.65, -0.95], [-0.65, 0.35], [0.65, 0.35]]) {
      n.push(part(new THREE.CylinderGeometry(0.26, 0.28, 1.95, 10).translate(x, 0.97, z), p.wall2));
      n.push(part(new THREE.ConeGeometry(0.34, 0.55, 10).translate(x, 2.2, z), '#4d5660'));
      pennant(n, t, x, z, 0.5, 2.45);
    }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      if ((i + j) % 2) continue;
      n.push(part(new THREE.BoxGeometry(0.18, 0.16, 0.18).translate(-0.52 + i * 0.35, 1.58, -0.82 + j * 0.35), p.wall));
    }
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < 0.3) continue;
      const x = Math.cos(a) * 3.0, z = Math.sin(a) * 3.0;
      n.push(part(new THREE.BoxGeometry(1.38, 0.55, 0.26).rotateY(-a + Math.PI / 2).translate(x, 0.28, z), p.wall2));
      n.push(part(new THREE.BoxGeometry(0.22, 0.14, 0.27).rotateY(-a + Math.PI / 2).translate(x, 0.62, z), p.wall2));
    }
    for (const sx of [-0.55, 0.55]) {
      n.push(part(new THREE.CylinderGeometry(0.28, 0.3, 0.95, 10).translate(sx, 0.47, 3.0), p.wall2));
      n.push(part(new THREE.ConeGeometry(0.34, 0.4, 10).translate(sx, 1.15, 3.0), '#4d5660'));
    }
    t.push(new THREE.BoxGeometry(0.6, 0.4, 0.02).translate(0, 1.0, 0.36)); // keep banner
    const houses: [number, number][] = [[1.9, 0.9], [-1.9, 0.8], [1.7, -1.4], [-1.8, -1.3], [0.9, 1.9], [-1.0, 1.9]];
    for (const [x, z] of houses) block(n, 1, 0.7, 0.55, 0.55, x, z);
    n.push(part(new THREE.ConeGeometry(0.16, 1.1, 6).translate(1.6, 1.25, -0.2), '#4d5660')); // church spire
    n.push(part(new THREE.BoxGeometry(0.4, 0.7, 0.4).translate(1.6, 0.35, -0.2), p.wall));
  } else if (era === 2) {
    // Town hall with portico and dome, clock tower, brick terraces.
    n.push(part(new THREE.BoxGeometry(4.0, 0.05, 4.0).translate(0, 0.06, 0), '#9a968e'));
    block(n, 2, 1.9, 1.0, 1.2, 0, -0.5);
    for (let i = 0; i < 5; i++) n.push(part(new THREE.CylinderGeometry(0.06, 0.07, 0.9, 8).translate(-0.7 + i * 0.35, 0.45, 0.18), '#e8e0cf'));
    n.push(part(new THREE.BoxGeometry(1.7, 0.1, 0.4).translate(0, 0.95, 0.2), '#e8e0cf'));
    t.push(new THREE.SphereGeometry(0.45, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.45, -0.5)); // dome in team colour
    n.push(part(new THREE.BoxGeometry(0.45, 2.3, 0.45).translate(-1.3, 1.15, -0.9), p.wall));
    n.push(part(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 14).rotateX(Math.PI / 2).translate(-1.3, 1.95, -0.66), '#f2ead6')); // clock
    n.push(part(roof(0.55, 0.5, 0.55, -1.3, 2.3, -0.9), p.roof));
    const rows: [number, number, number][] = [[1.6, 1.1, 0], [-1.6, 1.1, 0], [1.7, -1.5, 0], [0.4, 1.8, 1], [-0.8, 1.8, 1]];
    for (const [x, z, r] of rows) {
      const w = r ? 1.0 : 0.65, d = r ? 0.55 : 0.9;
      block(n, 2, w, 0.75, d, x, z);
    }
    pennant(n, t, 0.9, 0.3, 1.8);
    pennant(n, t, -0.9, 0.3, 1.8);
  } else {
    // Glass towers around a plaza.
    n.push(part(new THREE.BoxGeometry(4.2, 0.05, 4.2).translate(0, 0.06, 0), '#9b9a95'));
    const towers: [number, number, number, number, number][] = [[0.2, -0.6, 1.0, 3.4, 0.9], [-1.4, -0.9, 0.8, 2.5, 0.8], [1.5, -1.0, 0.75, 2.0, 0.75], [-1.5, 1.1, 0.9, 1.3, 0.9], [1.5, 1.2, 0.9, 1.1, 1.0]];
    for (const [x, z, w, h, d] of towers) {
      n.push(part(new THREE.BoxGeometry(w, h, d).translate(x, h / 2, z), GLASS));
      for (let k = 1; k * 0.4 < h; k++) n.push(part(new THREE.BoxGeometry(w + 0.02, 0.07, d + 0.02).translate(x, k * 0.4, z), p.wall));
      for (const sx of [-1, 1]) n.push(part(new THREE.BoxGeometry(0.06, h, 0.06).translate(x + sx * w / 2, h / 2, z + d / 2), p.wall));
      t.push(new THREE.BoxGeometry(w + 0.04, 0.12, d + 0.04).translate(x, h + 0.06, z)); // team crown
    }
    n.push(part(new THREE.CylinderGeometry(0.02, 0.04, 1.4, 5).translate(0.2, 4.1, -0.6), '#c9564a')); // antenna
    for (const [x, z] of [[-0.4, 1.4], [0.5, 1.6], [-0.2, 0.6]]) n.push(part(new THREE.SphereGeometry(0.22, 8, 6).translate(x, 0.32, z), '#5e8a46'));
  }
  return model(n, t, parent, 256);
}

/** Cities assembled from the Kenney kits. */
function cityKit(n: G[], t: G[], era: number): boolean {
  const p = PAL[era];
  const ring = (r: number, count: number, gap: number, f: (x: number, z: number, a: number, i: number) => void) => {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < gap) continue; // gate facing the camera
      f(Math.cos(a) * r, Math.sin(a) * r, a, i);
    }
  };
  if (era === 0) {
    // Chief's longhall, timber houses, palisade.
    ftHouse(n, t, 0, 1.8, 0.75, 1.1, 0, -0.3, { high: true, banner: true, seed: 1 });
    ring(1.95, 7, 0.3, (x, z, a, i) => ftHouse(n, t, 0, 0.62, 0.45, 0.55, x, z, { ry: -a - Math.PI / 2, seed: i + 3, high: i % 3 === 0 }));
    for (let i = 0; i < 30; i++) {
      const a = (i / 30) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < 0.28) continue;
      n.push(part(new THREE.CylinderGeometry(0.07, 0.08, 0.75 + (i % 3) * 0.06, 5).translate(Math.cos(a) * 3.0, 0.38, Math.sin(a) * 3.0), WOOD));
    }
    fit(n, t, 'fantasy-town-kit/cart', 0.9, 0.8, 0.5, 0, 0.35, 0.4);
    fit(n, t, 'fantasy-town-kit/stall-red', -0.8, 0.9, 0.35, 0, 0.55, Math.PI / 2);
    pennant(n, t, -0.5, 2.9, 1.3);
    pennant(n, t, 0.5, 2.9, 1.3);
    return true;
  }
  if (era === 1) {
    // Castle keep (team roofs), curtain wall with towers, town houses and a church.
    const keep = frame(0, 0, -0.4, 1.15);
    put(n, t, 'castle-kit/tower-square-base', { parent: keep });
    put(n, t, 'castle-kit/tower-square-mid-windows', { y: 1, parent: keep });
    put(n, t, 'castle-kit/tower-square-top-roof-high', { y: 2, parent: keep }) || put(n, t, 'castle-kit/tower-square-top-roof', { y: 2, parent: keep });
    for (const [x, z] of [[-0.85, -1.2], [0.85, -1.2], [-0.85, 0.35], [0.85, 0.35]]) {
      const f = frame(x, 0, z, 0.5);
      put(n, t, 'castle-kit/tower-hexagon-base', { parent: f });
      put(n, t, 'castle-kit/tower-hexagon-mid', { y: 1.3, parent: f });
      put(n, t, 'castle-kit/tower-hexagon-roof', { y: 2.3, parent: f });
    }
    ring(3.0, 14, 0.3, (x, z, a) => fit(n, t, 'castle-kit/wall', x, z, 1.4, 0.8, 0.42, -a + Math.PI / 2));
    ring(3.0, 7, 0.2, (_x, _z, a, i) => { if (i % 2 === 0) { const f = frame(Math.cos(a + 0.22) * 3, 0, Math.sin(a + 0.22) * 3, 0.45); put(n, t, 'castle-kit/tower-square-base', { parent: f }); put(n, t, 'castle-kit/tower-square-roof', { y: 1, parent: f }); } });
    for (const sx of [-0.62, 0.62]) {
      const f = frame(sx, 0, 3.0, 0.5);
      put(n, t, 'castle-kit/tower-square-base', { parent: f });
      put(n, t, 'castle-kit/tower-square-mid', { y: 1, parent: f });
      put(n, t, 'castle-kit/tower-square-top-roof', { y: 2, parent: f });
    }
    put(n, t, 'castle-kit/flag-banner-long', { x: 0.59, y: 0.3, z: -0.4, s: 0.55, parent: frame(0, 0, 0) });
    const houses: [number, number, number][] = [[1.95, 0.9, 0.8], [-1.95, 0.8, 0.7], [1.8, -1.35, 0.7], [-1.85, -1.3, 0.8], [1.0, 1.95, 0.7], [-1.05, 1.95, 0.75]];
    houses.forEach(([x, z, w], i) => ftHouse(n, t, 1, w, 0.55, 0.55, x, z, { ry: -Math.atan2(z, x) - Math.PI / 2, seed: i + 11, high: i % 2 === 0 }));
    n.push(part(new THREE.BoxGeometry(0.4, 0.75, 0.4).translate(1.75, 0.37, -0.25), p.wall)); // church
    n.push(part(new THREE.ConeGeometry(0.2, 1.1, 6).translate(1.75, 1.3, -0.25), '#4d5660'));
    fit(n, t, 'fantasy-town-kit/fountain-round-detail', 0, 1.2, 0.7, 0, 0.7);
    return true;
  }
  if (era === 2) {
    // Town hall with a team dome and clock tower, suburban streets, water tower.
    n.push(part(new THREE.BoxGeometry(4.0, 0.05, 4.0).translate(0, 0.06, 0), '#9a968e'));
    n.push(part(new THREE.BoxGeometry(1.9, 1.0, 1.2).translate(0, 0.5, -0.5), p.wall));
    for (let i = 0; i < 5; i++) n.push(part(new THREE.CylinderGeometry(0.06, 0.07, 0.9, 8).translate(-0.7 + i * 0.35, 0.45, 0.18), '#e8e0cf'));
    n.push(part(new THREE.BoxGeometry(2.0, 0.12, 1.35).translate(0, 1.0, -0.43), '#e8e0cf'));
    n.push(part(gable(1.0, 0.3, 0.5, 0, 1.06, 0.2), '#e8e0cf'));
    t.push(new THREE.SphereGeometry(0.45, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.4, -0.6));
    n.push(part(new THREE.BoxGeometry(0.45, 2.3, 0.45).translate(-1.3, 1.15, -0.9), p.wall));
    n.push(part(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 14).rotateX(Math.PI / 2).translate(-1.3, 1.95, -0.66), '#f2ead6'));
    n.push(part(roof(0.55, 0.5, 0.55, -1.3, 2.3, -0.9), p.roof));
    const homes: [number, number, number][] = [[1.7, 1.1, -Math.PI / 2], [-1.7, 1.0, Math.PI / 2], [1.75, -0.2, -Math.PI / 2], [1.6, -1.6, 0], [0.45, 1.85, Math.PI], [-0.75, 1.85, Math.PI], [-1.75, -0.1, Math.PI / 2]];
    homes.forEach(([x, z, ry], i) => fit(n, t, `city-kit-suburban/building-type-${'abcdefghij'[i % 10]}`, x, z, 0.85, 0, 0.75, ry));
    fit(n, t, 'city-kit-industrial/water-tower', -1.75, -1.6, 0.5, 1.3, 0.5);
    fit(n, t, 'city-kit-suburban/tree-large', 0.8, 0.85, 0.4, 0, 0.4);
    fit(n, t, 'city-kit-suburban/tree-large', -0.9, 0.8, 0.4, 0, 0.4);
    pennant(n, t, 0.95, 0.4, 1.6);
    pennant(n, t, -0.95, 0.4, 1.6);
    return true;
  }
  // Era 3: skyscrapers around a plaza.
  n.push(part(new THREE.BoxGeometry(4.2, 0.05, 4.2).translate(0, 0.06, 0), '#9b9a95'));
  const towers: [number, number, number, number, number, string][] = [
    [0.2, -0.7, 1.1, 3.6, 1.0, 'skyscraper-c'], [-1.45, -0.9, 0.9, 2.6, 0.9, 'skyscraper-a'], [1.5, -1.05, 0.85, 2.2, 0.85, 'skyscraper-b'],
    [-1.55, 1.05, 0.9, 1.4, 0.9, 'd'], [1.55, 1.15, 0.9, 1.2, 1.0, 'skyscraper-e'], [0.35, 1.75, 0.8, 0.9, 0.7, 'c'], [-0.5, 1.75, 0.7, 1.0, 0.7, 'f']];
  for (const [x, z, w, h, d, k] of towers) {
    const key = `city-kit-commercial/building-${k}`;
    if (!fit(n, t, key, x, z, w, h, d)) n.push(part(new THREE.BoxGeometry(w, h, d).translate(x, h / 2, z), GLASS));
    if (h > 2) t.push(new THREE.BoxGeometry(w * 0.6, 0.12, d * 0.6).translate(x, h + 0.06, z)); // team crown
  }
  n.push(part(new THREE.CylinderGeometry(0.02, 0.04, 1.2, 5).translate(0.2, 4.2, -0.7), '#c9564a'));
  for (const [x, z] of [[-0.4, 0.6], [0.6, 0.55]]) fit(n, t, 'city-kit-suburban/tree-small', x, z, 0.35, 0, 0.35);
  pennant(n, t, -0.1, 0.9, 1.5);
  return true;
}

// ------------------------------------------------------------------ other buildings

function barracksEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  block(n, era, 2.4, era === 3 ? 0.9 : 0.75, 1.2, 0, -0.45, era === 1 ? PAL[1].wall : undefined);
  if (era < 3) {
    for (const x of [-1.0, -0.3, 0.4, 1.1]) n.push(part(new THREE.CylinderGeometry(0.04, 0.04, 0.35, 5).translate(x, 0.17, 1.15), WOOD));
    n.push(part(new THREE.BoxGeometry(2.1, 0.04, 0.05).translate(0.05, 0.32, 1.15), WOOD));
  } else {
    n.push(part(new THREE.BoxGeometry(2.4, 0.03, 1.2).translate(0, 0.02, 0.75), '#6d6a64')); // parade ground
  }
  t.push(new THREE.BoxGeometry(2.42, 0.08, 0.02).translate(0, 0.55, 0.16)); // team stripe
  pennant(n, t, 0.9, 0.5, 1.3);
  return model(n, t, parent, 256);
}

function stableEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  block(n, era, 1.8, 0.7, 1.1, -0.25, -0.55);
  for (let i = 0; i < 6; i++) n.push(part(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 5).translate(-1.2 + i * 0.5, 0.15, 1.2), WOOD));
  n.push(part(new THREE.BoxGeometry(2.6, 0.04, 0.04).translate(0.05, 0.25, 1.2), WOOD));
  n.push(part(new THREE.CylinderGeometry(0.22, 0.24, 0.3, 8).rotateZ(Math.PI / 2).translate(1.0, 0.24, -0.6), '#d0b36a'));
  t.push(new THREE.BoxGeometry(0.5, 0.4, 0.02).translate(-0.25, 0.3, 0.01)); // stable door in team colour
  return model(n, t, parent, 256);
}

function libraryEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  const p = PAL[era];
  n.push(part(new THREE.BoxGeometry(2.4, 0.18, 1.8).translate(0, 0.09, 0), era === 3 ? '#8f979e' : '#cfc4ad'));
  if (era === 3) {
    n.push(part(new THREE.BoxGeometry(2.0, 1.3, 1.3).translate(0, 0.83, -0.1), GLASS));
    for (let k = 1; k < 4; k++) n.push(part(new THREE.BoxGeometry(2.02, 0.06, 1.32).translate(0, 0.18 + k * 0.32, -0.1), p.wall));
    t.push(new THREE.BoxGeometry(2.04, 0.1, 1.34).translate(0, 1.5, -0.1));
  } else {
    const wall = era === 2 ? p.wall : '#e4d3b2';
    n.push(part(new THREE.BoxGeometry(1.7, 0.85, 1.1).translate(0, 0.6, -0.15), wall));
    for (let i = 0; i < 6; i++) n.push(part(new THREE.CylinderGeometry(0.07, 0.08, 0.85, 8).translate(-1.0 + i * 0.4, 0.6, 0.6), '#efe3c8'));
    n.push(part(new THREE.BoxGeometry(2.3, 0.1, 1.7).translate(0, 1.07, 0), '#cfc4ad'));
    if (era === 2) t.push(new THREE.SphereGeometry(0.5, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.12, -0.15));
    else {
      n.push(part(roof(2.3, 0.45, 1.7, 0, 1.12, 0), era === 1 ? PAL[1].roof : '#cfc4ad'));
      t.push(new THREE.BoxGeometry(0.6, 0.18, 0.02).translate(0, 0.95, 0.86));
    }
  }
  return model(n, t, parent, 256);
}

function marketEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  n.push(part(new THREE.BoxGeometry(2.6, 0.06, 2.6).translate(0, 0.03, 0), PAL[era].ground));
  if (era >= 2) {
    // Covered market hall / shopping arcade.
    block(n, era, 2.0, era === 3 ? 0.8 : 0.9, 1.0, 0, -0.6);
    for (let i = 0; i < 3; i++) t.push(new THREE.BoxGeometry(0.55, 0.04, 0.4).rotateX(0.25).translate(-0.65 + i * 0.65, 0.62, 0.05));
    for (const [x, z] of [[-0.7, 0.9], [0.7, 0.9]]) n.push(part(new THREE.BoxGeometry(0.6, 0.2, 0.4).translate(x, 0.12, z), '#9b7a58'));
  } else {
    for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) {
      for (const [px, pz] of [[-0.3, -0.25], [0.3, -0.25], [-0.3, 0.25], [0.3, 0.25]]) n.push(part(new THREE.BoxGeometry(0.04, 0.55, 0.04).translate(x + px, 0.3, z + pz), WOOD));
      n.push(part(new THREE.BoxGeometry(0.6, 0.2, 0.4).translate(x, 0.2, z), '#9b7a58'));
      n.push(part(new THREE.SphereGeometry(0.07, 6, 4).translate(x - 0.1, 0.35, z), ['#c98b55', '#9cba6a', '#e0b866', '#b4a6d2'][(x > 0 ? 1 : 0) + (z > 0 ? 2 : 0)]));
      t.push(new THREE.BoxGeometry(0.72, 0.04, 0.62).rotateX(0.2).translate(x, 0.6, z));
    }
  }
  return model(n, t, parent, 256);
}

function siegeEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  const p = PAL[era];
  if (era >= 2) {
    // Foundry / arsenal.
    block(n, era, 2.4, 1.0, 1.6, 0, -0.3);
    n.push(part(new THREE.CylinderGeometry(0.14, 0.18, 1.6, 10).translate(-0.9, 1.3, -0.8), p.wall2));
    n.push(part(new THREE.BoxGeometry(0.8, 0.7, 0.05).translate(0.4, 0.35, 0.51), '#3c4044'));
  } else {
    for (const [x, z] of [[-1.1, -0.9], [1.1, -0.9], [-1.1, 0.3], [1.1, 0.3]]) n.push(part(new THREE.BoxGeometry(0.12, 0.9, 0.12).translate(x, 0.45, z), DARK_WOOD));
    n.push(part(new THREE.BoxGeometry(2.4, 0.5, 0.1).translate(0, 0.25, -0.95), p.wall));
    eraRoof(n, era, 2.4, 1.4, 0, 0.9, -0.3, 0.4);
    n.push(part(new THREE.BoxGeometry(0.1, 1.5, 0.1).translate(0.9, 0.75, 0.95), WOOD));
    n.push(part(new THREE.BoxGeometry(0.08, 0.08, 1.0).rotateX(0.35).translate(0.9, 1.4, 0.6), WOOD));
  }
  pennant(n, t, -0.6, 0.9, 1.4);
  return model(n, t, parent, 256);
}

function farmEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  n.push(part(new THREE.BoxGeometry(2.9, 0.08, 2.9).translate(0, 0.04, 0), '#7a5c3e'));
  const crop = era >= 2 ? ['#c9b458', '#d4c060'] : ['#c9b458', '#a7b84f'];
  const cropKey = era >= 2 ? 'nature-kit/crops_cornStageC' : 'nature-kit/crops_wheatStageB';
  if (has(cropKey)) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) fit(n, t, cropKey, -1.1 + j * 0.4, -1.15 + i * 0.4, 0.36, era >= 2 ? 0.42 : 0.3, 0.3, (i + j) * 1.3, 0.06);
  } else {
    for (let i = 0; i < 6; i++) n.push(part(new THREE.BoxGeometry(2.0, 0.16, 0.16).translate(-0.3, 0.12, -1.15 + i * 0.4), crop[i % 2]));
  }
  if (era >= 2) {
    n.push(part(new THREE.CylinderGeometry(0.22, 0.22, 1.1, 12).translate(1.15, 0.55, -1.05), era === 3 ? '#cfccc3' : '#9a5f48')); // silo
    n.push(part(new THREE.SphereGeometry(0.22, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(1.15, 1.1, -1.05), '#8d949b'));
    t.push(new THREE.BoxGeometry(0.45, 0.06, 0.45).translate(1.15, 0.6, -0.45));
  } else {
    block(n, era, 0.5, 0.4, 0.5, 1.1, -1.05);
    t.push(new THREE.BoxGeometry(0.2, 0.14, 0.02).translate(1.1, 0.25, -0.79));
  }
  for (const [fx, fz] of [[-1.42, -1.42], [1.42, 1.42], [-1.42, 1.42]]) n.push(part(new THREE.BoxGeometry(0.07, 0.3, 0.07).translate(fx, 0.15, fz), DARK_WOOD));
  return model(n, t, parent, 512);
}

function woodCampEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  block(n, era, 0.9, 0.6, 0.8, -0.3, -0.2);
  if (!fit(n, t, 'nature-kit/log_stack', 0.35, 0.5, 1.0, 0.45, 0.55, Math.PI / 2)) {
    for (let i = 0; i < 3; i++) n.push(part(new THREE.CylinderGeometry(0.11, 0.11, 1.0, 6).rotateZ(Math.PI / 2).translate(0.35, 0.11 + (i === 2 ? 0.19 : 0), 0.45 + (i === 2 ? 0 : i * 0.22 - 0.11)), '#a07a52'));
  }
  fit(n, t, 'nature-kit/stump_round', 0.7, -0.1, 0.3, 0.2, 0.3);
  if (era >= 2) n.push(part(new THREE.CylinderGeometry(0.25, 0.25, 0.04, 16).rotateX(Math.PI / 2).translate(0.5, 0.3, -0.5), '#9aa1a6')); // saw blade
  else n.push(part(new THREE.CylinderGeometry(0.16, 0.18, 0.22, 7).translate(0.55, 0.11, -0.45), '#7a5a3f'));
  pennant(n, t, -0.75, 0.25, 1.0);
  return model(n, t, parent, 512);
}

function mineEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  if (!fit(n, t, 'castle-kit/rocks-large', -0.15, -0.25, 1.8, 0.75, 1.4)) {
    n.push(part(new THREE.DodecahedronGeometry(0.85, 0).scale(1, 0.6, 1).translate(-0.15, 0.25, -0.2), '#7d7a78'));
  }
  n.push(part(new THREE.BoxGeometry(0.42, 0.42, 0.1).translate(-0.15, 0.25, 0.42), '#2a2520'));
  if (era >= 2) {
    // Headframe over the shaft.
    for (const sx of [-0.25, 0.25]) n.push(part(new THREE.BoxGeometry(0.06, 1.4, 0.06).rotateZ(sx * 0.3).translate(0.55 + sx * 0.4, 0.7, 0.3), era === 3 ? '#8d949b' : '#5d4330'));
    n.push(part(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 12).rotateX(Math.PI / 2).translate(0.55, 1.35, 0.3), '#3c4044'));
    block(n, era, 0.5, 0.4, 0.45, 0.62, -0.35);
  } else {
    n.push(part(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(-0.4, 0.25, 0.48), '#6b4f3a'));
    n.push(part(new THREE.BoxGeometry(0.07, 0.5, 0.07).translate(0.1, 0.25, 0.48), '#6b4f3a'));
    n.push(part(new THREE.BoxGeometry(0.6, 0.08, 0.1).translate(-0.15, 0.52, 0.48), '#6b4f3a'));
    block(n, era, 0.5, 0.4, 0.45, 0.62, 0.35);
  }
  pennant(n, t, 0.62, -0.6, 0.9);
  return model(n, t, parent, 512);
}

function dockEra(parent: THREE.Object3D, era: number) {
  const n: G[] = [];
  const t: G[] = [];
  block(n, era, 1.4, 0.7, 1.2, -0.6, 0.4);
  n.push(part(new THREE.BoxGeometry(1.0, 0.08, 3.0).translate(0.7, 0.12, -0.9), era === 3 ? '#8d8a84' : '#a7865f'));
  for (let i = 0; i < 5; i++) for (const x of [0.25, 1.15]) n.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.6, 5).translate(x, -0.15, 0.4 - i * 0.65), DARK_WOOD));
  if (era >= 2) {
    n.push(part(new THREE.BoxGeometry(0.12, 1.8, 0.12).translate(-1.1, 0.9, -0.6), era === 3 ? '#c9564a' : WOOD)); // crane
    n.push(part(new THREE.BoxGeometry(0.1, 0.1, 1.2).translate(-1.1, 1.75, -1.0), era === 3 ? '#c9564a' : WOOD));
  } else {
    n.push(part(new THREE.BoxGeometry(0.08, 1.4, 0.08).translate(-1.1, 0.7, -0.6), WOOD));
    n.push(part(new THREE.BoxGeometry(0.08, 0.08, 0.9).translate(-1.1, 1.35, -0.95), WOOD));
  }
  pennant(n, t, 1.15, -2.3, 1.0, 0.12);
  return model(n, t, parent, 256);
}

const KIND_OF = new Map<(p: THREE.Object3D, era: number) => InstancedModel, EntityKind>([
  [cityEra, EntityKind.City], [barracksEra, EntityKind.Barracks], [stableEra, EntityKind.Stable], [libraryEra, EntityKind.Library],
  [marketEra, EntityKind.Market], [siegeEra, EntityKind.SiegeWorks], [farmEra, EntityKind.Farm], [woodCampEra, EntityKind.WoodCamp],
  [mineEra, EntityKind.Mine],
]);

/**
 * Quaternius "Ultimate Fantasy RTS" buildings: the wooden First Age set for
 * era 0, the stone Second Age set for eras 1–2 (cities keep their own era 2
 * look). Roofs and banners carry the team colour. Returns null to fall back.
 */
function rtsEra(parent: THREE.Object3D, kind: EntityKind, era: number): InstancedModel | null {
  if (era >= 3 || (kind === EntityKind.City && era >= 2) || !has('q/rts/city0')) return null;
  const age = era === 0 ? 0 : 1;
  const n: G[] = [];
  const t: G[] = [];
  const q = (name: string, x: number, z: number, w: number, d = w, ry = 0, h = -1) => fit(n, t, `q/rts/${name}`, x, z, w, h, d, ry);
  switch (kind) {
    case EntityKind.City:
      n.push(part(new THREE.CylinderGeometry(2.6, 2.7, 0.06, 24).translate(0, 0.03, 0), PAL[era].ground));
      q(`city${age}`, 0, 0, 4.9);
      break;
    case EntityKind.Barracks: q(`barracks${age}`, 0, 0, 2.9); break;
    case EntityKind.Stable: q(`stable${age}`, 0, 0, 2.9); break;
    case EntityKind.Library: q(`library${age}`, 0, 0, 2.8); break;
    case EntityKind.Market: q(`market${age}`, 0, 0, 2.9); break;
    case EntityKind.SiegeWorks: q(`siege${age}`, 0, 0, 2.9); break;
    case EntityKind.Mine: q('mine', 0, 0, 1.95); break;
    case EntityKind.WoodCamp:
      q(`camp${age}`, -0.25, -0.2, 1.4);
      q('logs', 0.45, 0.55, 0.9);
      break;
    case EntityKind.Farm:
      if (age === 0) {
        q('farm0', 0, 0, 2.9, 2.9, 0, 0.08);
        const crop = 'nature-kit/crops_wheatStageB';
        if (has(crop)) for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) fit(n, t, crop, -1.1 + j * 0.4, -1.15 + i * 0.4, 0.36, 0.3, 0.3, (i + j) * 1.3, 0.06);
        q('hut', 1.05, -1.05, 0.8);
      } else q('farm1', 0, 0, 2.95);
      break;
    default:
      return null;
  }
  if (!n.length) return null;
  if (!t.length) t.push(new THREE.BoxGeometry(0.01, 0.01, 0.01).translate(0, -1, 0));
  return model(n, t, parent, kind === EntityKind.Farm || kind === EntityKind.Mine || kind === EntityKind.WoodCamp ? 512 : 256);
}

/** Era variants for every building that changes with the age. */
export function eraBuildings(parent: THREE.Object3D): Partial<Record<EntityKind, InstancedModel[]>> {
  const four = (f: (p: THREE.Object3D, era: number) => InstancedModel) => [0, 1, 2, 3].map((era) => {
    const kind = KIND_OF.get(f);
    return (kind !== undefined ? rtsEra(parent, kind, era) : null) ?? f(parent, era);
  });
  return {
    [EntityKind.City]: four(cityEra),
    [EntityKind.Barracks]: four(barracksEra),
    [EntityKind.Stable]: four(stableEra),
    [EntityKind.Library]: four(libraryEra),
    [EntityKind.Market]: four(marketEra),
    [EntityKind.SiegeWorks]: four(siegeEra),
    [EntityKind.Farm]: four(farmEra),
    [EntityKind.WoodCamp]: four(woodCampEra),
    [EntityKind.Mine]: four(mineEra),
    [EntityKind.Dock]: four(dockEra),
  };
}
