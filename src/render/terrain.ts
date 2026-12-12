import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { outcrops } from './outcrops';
import { woodland } from './woodland';
import { DepositKind, SEA_LEVEL, Terrain } from '../data/terrain';
import { MapData } from '../sim/mapgen';
import { hash2 } from '../sim/rng';
import { fbm } from '../sim/noise';
import { groundMaterial, Water } from './surfaces';
import { climateLook } from './climate';

export const HEIGHT_SCALE = 0.055;
export const WATER_Y = SEA_LEVEL * HEIGHT_SCALE - 0.15;

/** Ground colors: natural, slightly warm, tuned to sit well beside the Mocha UI. */
export const TERRAIN_COLORS: Record<number, string> = {
  [Terrain.DeepWater]: '#3d5d74',
  [Terrain.Shallows]: '#6f8f8a',
  [Terrain.Beach]: '#d9c89b',
  [Terrain.Grass]: '#78a04f',
  [Terrain.Steppe]: '#a9a764',
  [Terrain.Hill]: '#8f8a62',
  [Terrain.Mountain]: '#8e8b91',
  [Terrain.Ford]: '#8aa596',
};

/**
 * Height in world units at tile-space (x, y), interpolated from the same corner
 * heights the ground mesh is built from, so units and props sit exactly on the
 * drawn ground instead of sinking into slopes.
 */
export function sampleHeight(map: MapData, x: number, y: number): number {
  const s = map.size;
  const fx = Math.max(0, Math.min(s - 0.001, x));
  const fy = Math.max(0, Math.min(s - 0.001, y));
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const a = vertexHeight(map, x0, y0), b = vertexHeight(map, x0 + 1, y0);
  const c = vertexHeight(map, x0, y0 + 1), d = vertexHeight(map, x0 + 1, y0 + 1);
  const top = a + (b - a) * tx;
  const bot = c + (d - c) * tx;
  return top + (bot - top) * ty;
}

/** Raw tile height near a vertex (clamped to the map), for slope shading. */
function vertexRaw(map: MapData, vx: number, vy: number): number {
  const s = map.size;
  const x = Math.max(0, Math.min(s - 1, vx)), y = Math.max(0, Math.min(s - 1, vy));
  return Math.max(map.height[y * s + x], SEA_LEVEL - 14);
}

/** Height of a ground-mesh vertex: the average of the four tiles around it. */
function vertexHeight(map: MapData, vx: number, vy: number): number {
  const s = map.size;
  let hs = 0, n = 0;
  for (let dy = -1; dy <= 0; dy++) for (let dx = -1; dx <= 0; dx++) {
    const tx = vx + dx, ty = vy + dy;
    if (tx < 0 || ty < 0 || tx >= s || ty >= s) continue;
    hs += Math.max(map.height[ty * s + tx], SEA_LEVEL - 14);
    n++;
  }
  return (hs / n) * HEIGHT_SCALE;
}

/**
 * Level the ground under a building footprint (inclusive tile rect), blending
 * one tile around it, so buildings on slopes sit flat instead of sinking into
 * the hillside. Visual only: changes the client's copy of the heights and the
 * ground mesh; the simulation never reads them.
 */
export function flattenUnder(ground: THREE.Mesh, map: MapData, x0: number, y0: number, x1: number, y1: number) {
  const s = map.size;
  let sum = 0, n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (x < 0 || y < 0 || x >= s || y >= s) continue;
    sum += map.height[y * s + x];
    n++;
  }
  if (!n) return;
  const target = Math.max(SEA_LEVEL + 3, Math.round(sum / n));
  for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) {
    if (x < 0 || y < 0 || x >= s || y >= s) continue;
    const i = y * s + x;
    const inside = x >= x0 && x <= x1 && y >= y0 && y <= y1;
    // Water next to a dock keeps its depth.
    if (!inside && map.height[i] < SEA_LEVEL) continue;
    map.height[i] = inside ? target : Math.round((map.height[i] + target) / 2);
  }
  const pos = ground.geometry.attributes.position as THREE.BufferAttribute;
  for (let vy = y0 - 1; vy <= y1 + 2; vy++) for (let vx = x0 - 1; vx <= x1 + 2; vx++) {
    if (vx < 0 || vy < 0 || vx > s || vy > s) continue;
    pos.setY(vy * (s + 1) + vx, vertexHeight(map, vx, vy));
  }
  pos.needsUpdate = true;
  ground.geometry.computeVertexNormals();
}

/** Build the visible landscape and its animated water layer. */
export function buildTerrain(map: MapData) {
  const group = new THREE.Group();
  const s = map.size;

  // --- ground mesh: one vertex per tile corner, colors blended from 4 tiles
  const geo = new THREE.BufferGeometry();
  const vcount = (s + 1) * (s + 1);
  const pos = new Float32Array(vcount * 3);
  const col = new Float32Array(vcount * 3);
  const cover = new Uint8Array(vcount * 2);
  const tmp = new THREE.Color();
  const acc = new THREE.Color();
  const look = climateLook(map.climate);
  const snow = new THREE.Color('#eef1f4');
  const forestTint = new THREE.Color(look.forestTint);
  const lush = new THREE.Color(look.lush);
  const dry = new THREE.Color(look.dry);
  const rock = new THREE.Color(look.rock);
  for (let vy = 0; vy <= s; vy++) {
    for (let vx = 0; vx <= s; vx++) {
      let hs = 0;
      let n = 0;
      acc.setRGB(0, 0, 0);
      let forestN = 0;
      let mountainN = 0;
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = -1; dx <= 0; dx++) {
          const tx = vx + dx;
          const ty = vy + dy;
          if (tx < 0 || ty < 0 || tx >= s || ty >= s) continue;
          const i = ty * s + tx;
          hs += Math.max(map.height[i], SEA_LEVEL - 14);
          tmp.set(look.ground[map.terrain[i] as Terrain]);
          acc.r += tmp.r; acc.g += tmp.g; acc.b += tmp.b;
          forestN += map.forest[i];
          if (map.terrain[i] === Terrain.Mountain) mountainN++;
          n++;
        }
      }
      const h = hs / n;
      const vi = vy * (s + 1) + vx;
      pos[vi * 3] = vx;
      pos[vi * 3 + 1] = h * HEIGHT_SCALE;
      pos[vi * 3 + 2] = vy;
      cover[vi * 2] = Math.round(255 * forestN / n);
      cover[vi * 2 + 1] = Math.round(255 * mountainN / n);
      acc.r /= n; acc.g /= n; acc.b /= n;
      if (forestN > 0) acc.lerp(forestTint, (forestN / n) * 0.72);
      // Painterly variation: broad patches of lush and dry grass.
      const patch = fbm(vx / 14, vy / 14, 991, 3) - 0.5;
      if (patch > 0) acc.lerp(lush, Math.min(0.35, patch * 1.2));
      else acc.lerp(dry, Math.min(0.3, -patch * 1.0));
      // Steep ground shows bare rock.
      const slope = Math.abs(vertexRaw(map, vx + 1, vy) - vertexRaw(map, vx - 1, vy)) + Math.abs(vertexRaw(map, vx, vy + 1) - vertexRaw(map, vx, vy - 1));
      if (slope > 14 && h > SEA_LEVEL + 4) acc.lerp(rock, Math.min(0.75, (slope - 14) / 30));
      // Ridges read as bare rock; in snowy lands their tops are white.
      if (mountainN) acc.lerp(look.snowPeaks ? snow : rock, (mountainN / n) * (look.snowPeaks ? 0.85 : 0.5));
      // Occlusion in the hollows and under dense canopies, baked into the mesh.
      const neighbours = vertexRaw(map, vx - 2, vy) + vertexRaw(map, vx + 2, vy)
        + vertexRaw(map, vx, vy - 2) + vertexRaw(map, vx, vy + 2);
      const hollow = Math.min(0.22, Math.max(0, neighbours / 4 - h) * 0.045);
      acc.multiplyScalar((1 - hollow) * (1 - forestN / n * 0.25));
      const jitter = (hash2(vx, vy, 77) - 0.5) * 0.025;
      col[vi * 3] = acc.r + jitter;
      col[vi * 3 + 1] = acc.g + jitter;
      col[vi * 3 + 2] = acc.b + jitter * 0.5;
    }
  }
  const idx = new Uint32Array(s * s * 6);
  let k = 0;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const a = y * (s + 1) + x;
      const b = a + 1;
      const c = a + (s + 1);
      const d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('cover', new THREE.BufferAttribute(cover, 2, true));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(
    geo,
    groundMaterial(look, map.climate, WATER_Y),
  );
  ground.receiveShadow = true;
  ground.name = 'ground';
  group.add(ground);

  const water = new Water(s, look, WATER_Y, geo.attributes.position as THREE.BufferAttribute);
  group.add(water.mesh);

  const wind = { value: 0 };
  const clearing = new Clearing(map.size);
  const trees = woodland(map, sampleHeight, clearing.register, wind);
  group.add(trees.group);
  group.add(understory(map, clearing, wind));
  group.add(outcrops(map, sampleHeight, WATER_Y, clearing.register));
  group.add(buildDeposits(map));
  return { group, ground, water, trees, clearing };
}

/**
 * Low, tufted plants at the margins of woods. They share one draw call and
 * the same clearing index as trees, so a foundation removes them as well.
 */
function understory(map: MapData, clearing: Clearing, wind: { value: number }) {
  const pos: number[] = [], col: number[] = [];
  for (let i = 0; i < 14; i++) {
    const a = i * 2.4, x = Math.cos(a), z = Math.sin(a);
    const r = 0.13 * hash2(i, 0, 1), h = 0.08 + hash2(i, 1, 2) * 0.16;
    const w = 0.018 + 0.015 * hash2(i, 0, 3);
    pos.push(x * r - z * w, -0.025, z * r + x * w, x * r + z * w, -0.025, z * r - x * w,
      x * (r + 0.13), h, z * (r + 0.13));
    col.push(0.24, 0.24, 0.22, 0.48, 0.48, 0.35, 1.35, 1.2, 0.95);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const look = climateLook(map.climate);
  const green = new THREE.Color(look.lush), straw = new THREE.Color(look.dry);
  const sites: number[] = [];
  const s = map.size;
  for (let y = 1; y < s - 1; y++) for (let x = 1; x < s - 1; x++) {
    const i = y * s + x;
    if (map.terrain[i] >= Terrain.Beach && map.terrain[i] <= Terrain.Hill &&
      (map.terrain[i - s] <= Terrain.Shallows || map.terrain[i + s] <= Terrain.Shallows ||
       map.terrain[i - 1] <= Terrain.Shallows || map.terrain[i + 1] <= Terrain.Shallows)) {
      if (hash2(x, y, 92) < .49 && map.climate !== 'arid') sites.push(i);
      continue;
    }
    if (map.terrain[i] === Terrain.Beach) {
      if (hash2(x, y, 92) < .21 && map.climate !== 'snow') sites.push(i);
      continue;
    }
    if (map.terrain[i] < Terrain.Grass || map.terrain[i] > Terrain.Hill) continue;
    if (!map.forest[i] && !map.forest[i - 1] && !map.forest[i + 1] && !map.forest[i - s] && !map.forest[i + s]) continue;
    if (hash2(x, y, 31) < 0.58) sites.push(i);
  }
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
    side: THREE.DoubleSide, vertexColors: true,
  }), sites.length);
  mesh.name = 'Understory';
  mesh.material.customProgramCacheKey = () => 'meadow';
  mesh.material.onBeforeCompile = shader => {
    shader.uniforms.wind = wind;
    shader.vertexShader = 'uniform float wind;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float phase = wind * 1.46 + dot(instanceMatrix[3].xz, vec2(.44,.28));
      transformed.x += max(0., position.y) * (.19 * sin(phase) + .048 * sin(phase * 2.7));
    `);
  };
  const m = new THREE.Matrix4(), color = new THREE.Color();
  sites.forEach((i, j) => {
    const tx = i % s, ty = Math.floor(i / s);
    const x = tx + 0.18 + 0.64 * hash2(tx, ty, 33), z = ty + 0.18 + 0.64 * hash2(tx, ty, 34);
    const size = .48 + hash2(tx, ty, 35) * (map.forest[i] ? 1.05 : .73);
    m.makeScale(size, size, size).setPosition(x, sampleHeight(map, x, z), z);
    mesh.setMatrixAt(j, m);
    mesh.setColorAt(j, color.copy(green).lerp(straw, hash2(tx, ty, 36)).multiplyScalar(0.83));
    clearing.register(mesh, j, x, z, size * 0.25);
  });
  return mesh;
}

/** A piece of a merged model, painted one colour. */
function painted(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = out.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

/** The model that marks a rare resource, about one tile across, standing on y = 0. */
function rareModel(kind: DepositKind): THREE.BufferGeometry | null {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, color: string) => parts.push(painted(g, color));
  const WOOD = '#7a5a3c', DARK = '#5a4130';
  if (kind === DepositKind.Spices) {
    // Burlap sacks, rolled open, heaped with spice; a low tray of baskets.
    add(new THREE.BoxGeometry(0.9, 0.06, 0.6).translate(0, 0.03, 0), WOOD);
    const sacks: [number, number, string][] = [[-0.25, -0.1, '#c8642a'], [0.2, -0.12, '#d9a23b'], [-0.02, 0.2, '#8f2f1f']];
    for (const [x, z, spice] of sacks) {
      add(new THREE.CylinderGeometry(0.15, 0.18, 0.28, 8).translate(x, 0.2, z), '#b39a72');
      add(new THREE.CylinderGeometry(0.17, 0.15, 0.04, 8).translate(x, 0.35, z), '#9c8460'); // rolled lip
      add(new THREE.ConeGeometry(0.14, 0.12, 8).translate(x, 0.41, z), spice);
    }
    add(new THREE.CylinderGeometry(0.11, 0.08, 0.08, 8).translate(0.32, 0.1, 0.18), '#a5824f');
    add(new THREE.ConeGeometry(0.09, 0.06, 8).translate(0.32, 0.17, 0.18), '#6b8f3a');
  } else if (kind === DepositKind.Silk) {
    // Bolts of dyed cloth stacked on a pallet.
    add(new THREE.BoxGeometry(1.0, 0.08, 0.7).translate(0, 0.04, 0), WOOD);
    for (const x of [-0.4, 0, 0.4]) add(new THREE.BoxGeometry(0.08, 0.06, 0.7).translate(x, 0.11, 0), DARK);
    const bolt = (z: number, y: number, color: string) =>
      add(new THREE.CylinderGeometry(0.11, 0.11, 0.85, 10).rotateZ(Math.PI / 2).translate(0, y, z), color);
    bolt(-0.22, 0.25, '#b8325a');
    bolt(0, 0.25, '#2f8a86');
    bolt(0.22, 0.25, '#d9b44a');
    bolt(-0.11, 0.44, '#7a4fa0');
    bolt(0.11, 0.44, '#e8e0cf');
  } else if (kind === DepositKind.Gems) {
    // A grey outcrop with violet crystals breaking through.
    add(new THREE.DodecahedronGeometry(0.42, 0).scale(1.2, 0.55, 1).translate(0, 0.15, 0), '#8a8784');
    add(new THREE.DodecahedronGeometry(0.22, 0).translate(0.38, 0.08, 0.2), '#7b7875');
    const crystals: [number, number, number, number, number, string][] = [
      [0, 0, 0.55, 0, 0, '#9b6ad6'], [0.18, 0.1, 0.4, 0.4, 0.3, '#c3a3f0'], [-0.2, 0.05, 0.42, -0.35, 0.2, '#8457c4'],
      [0.05, -0.2, 0.35, 0.1, -0.45, '#b48ee8'], [-0.08, 0.22, 0.3, -0.2, 0.5, '#a47ce0'],
    ];
    for (const [x, z, h, rz, rx, color] of crystals) {
      const g = new THREE.OctahedronGeometry(0.1, 0).scale(1, h / 0.2, 1);
      add(g.rotateZ(rz).rotateX(rx).translate(x, 0.3 + h * 0.3, z), color);
    }
  } else if (kind === DepositKind.Horses) {
    // A rail paddock with a hay bale and a trough.
    const half = 0.6;
    for (const x of [-half, 0, half]) for (const z of [-half, half]) add(new THREE.BoxGeometry(0.06, 0.4, 0.06).translate(x, 0.2, z), DARK);
    for (const z of [-half, half]) for (const x of [-half, half]) if (x !== 0) add(new THREE.BoxGeometry(0.06, 0.4, 0.06).translate(x, 0.2, z * 0), DARK);
    for (const y of [0.18, 0.32]) {
      for (const z of [-half, half]) add(new THREE.BoxGeometry(half * 2 + 0.04, 0.04, 0.03).translate(0, y, z), WOOD);
      for (const x of [-half, half]) add(new THREE.BoxGeometry(0.03, 0.04, half * 2 + 0.04).translate(x, y, 0), WOOD);
    }
    add(new THREE.BoxGeometry(0.32, 0.2, 0.22).translate(-0.25, 0.1, -0.2), '#d6b65a');
    add(new THREE.BoxGeometry(0.3, 0.18, 0.2).translate(-0.18, 0.09, 0.08), '#c9a64c');
    add(new THREE.BoxGeometry(0.4, 0.12, 0.16).translate(0.25, 0.06, 0.3), WOOD);
    add(new THREE.BoxGeometry(0.34, 0.02, 0.1).translate(0.25, 0.115, 0.3), '#4c7fa8');
  } else return null;
  return mergeGeometries(parts)!;
}

function buildDeposits(map: MapData): THREE.Group {
  const group = new THREE.Group();
  const rares = map.deposits.filter((d) => d.kind >= DepositKind.Spices && d.kind <= DepositKind.Horses);
  const wet = (d: { x: number; y: number }) => map.terrain[d.y * map.size + d.x] <= Terrain.Shallows;
  const oils = map.deposits.filter((d) => d.kind === DepositKind.Oil && !wet(d));
  const seaOils = map.deposits.filter((d) => d.kind === DepositKind.Oil && wet(d));

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();

  // Rare resources: a small scene per kind (spice sacks, silk bolts, a gem outcrop, a paddock).
  const byKind = new Map<DepositKind, typeof rares>();
  for (const d of rares) byKind.set(d.kind, [...(byKind.get(d.kind) ?? []), d]);
  for (const [kind, list] of byKind) {
    const geo = rareModel(kind);
    if (!geo) continue;
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), list.length);
    list.forEach((d, i) => {
      const px = d.x + 0.5, pz = d.y + 0.5;
      q.setFromEuler(e.set(0, hash2(d.x, d.y, 41) * Math.PI * 2, 0));
      m.compose(v.set(px, sampleHeight(map, px, pz), pz), q, sc.set(1, 1, 1));
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // Oil: an irregular tar seep with a stained rim and a glossy surface.
  // Hidden until the player reaches the Industrial age (see GameScene.setOilVisible).
  const oil = new THREE.Group();
  oil.name = 'oil';
  oil.visible = false;
  const seep = (seed: number) => {
    const shape = new THREE.Shape();
    const pts = 11;
    for (let k = 0; k <= pts; k++) {
      const a = (k / pts) * Math.PI * 2;
      const r = 0.5 + hash2(seed, k % pts, 31) * 0.25;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (k === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
    }
    return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  };
  const rimMat = new THREE.MeshLambertMaterial({ color: '#5b4a39', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const tarMat = new THREE.MeshPhongMaterial({ color: '#1f1b17', shininess: 140, specular: new THREE.Color('#9a8a6a'), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const d of oils) {
    const px = d.x + 0.5, pz = d.y + 0.5;
    const y = sampleHeight(map, px, pz) + 0.06;
    const rim = new THREE.Mesh(seep(d.x * 7 + d.y), rimMat);
    rim.scale.set(1.5, 1, 1.3);
    rim.position.set(px, y, pz);
    const tar = new THREE.Mesh(seep(d.x * 13 + d.y * 3), tarMat);
    tar.scale.set(1.05, 1, 0.9);
    tar.position.set(px, y + 0.01, pz);
    oil.add(rim, tar);
  }
  // Offshore fields: a dark sheen on the water with a marker buoy.
  const slickMat = new THREE.MeshPhongMaterial({ color: '#16130f', shininess: 160, specular: new THREE.Color('#b6a7d8'), transparent: true, opacity: 0.75, depthWrite: false });
  const buoyGeo = mergeGeometries([
    painted(new THREE.CylinderGeometry(0.09, 0.12, 0.2, 8).translate(0, 0.08, 0), '#c9503f'),
    painted(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 4).translate(0, 0.32, 0), '#3a3f38'),
    painted(new THREE.BoxGeometry(0.12, 0.08, 0.02).translate(0.06, 0.42, 0), '#e4d3b2'),
  ])!;
  const buoyMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  for (const d of seaOils) {
    const px = d.x + 0.5, pz = d.y + 0.5;
    const slick = new THREE.Mesh(seep(d.x * 5 + d.y * 11), slickMat);
    slick.scale.set(1.6, 1, 1.3);
    slick.position.set(px, WATER_Y + 0.02, pz);
    const buoy = new THREE.Mesh(buoyGeo, buoyMat);
    buoy.position.set(px + 0.6, WATER_Y, pz - 0.4);
    slick.renderOrder = 3;
    oil.add(slick, buoy);
  }
  group.add(oil);

  // Fish: rings on the water and fins breaking the surface. Whales: a dark back and a blow.
  const fish = map.deposits.filter((d) => d.kind === DepositKind.Fish);
  const whales = map.deposits.filter((d) => d.kind === DepositKind.Whale);
  const waterSet = (list: typeof fish, geo: THREE.BufferGeometry, transparent = false) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, transparent, opacity: transparent ? 0.85 : 1, depthWrite: !transparent }), list.length);
    list.forEach((d, i) => {
      q.setFromEuler(e.set(0, hash2(d.x, d.y, 43) * Math.PI * 2, 0));
      m.compose(v.set(d.x + 0.5, WATER_Y + 0.01, d.y + 0.5), q, sc.set(1, 1, 1));
      mesh.setMatrixAt(i, m);
    });
    mesh.renderOrder = 3; // over the water surface
    group.add(mesh);
  };
  const fin = (x: number, z: number, r: number) => new THREE.ConeGeometry(0.07, 0.2, 3).rotateZ(-0.35).rotateY(r).translate(x, 0.07, z);
  // A jumping fish: a silver body arcing out of the water.
  const leaper = (x: number, z: number, r: number) => new THREE.SphereGeometry(0.1, 6, 4).scale(1.8, 0.7, 0.7).rotateZ(0.6).rotateY(r).translate(x, 0.22, z);
  waterSet(fish, mergeGeometries([
    painted(new THREE.RingGeometry(0.3, 0.38, 24).rotateX(-Math.PI / 2), '#f2fbfc'),
    painted(new THREE.RingGeometry(0.62, 0.67, 28).rotateX(-Math.PI / 2), '#d6eef2'),
    painted(new THREE.RingGeometry(0.92, 0.95, 32).rotateX(-Math.PI / 2), '#c2e2e8'),
    painted(fin(0.18, -0.1, 0.3), '#b8c4ca'), painted(fin(-0.25, 0.15, 2.1), '#b8c4ca'), painted(fin(0.05, 0.3, 4.0), '#c9d3d8'),
    painted(leaper(-0.05, -0.25, 1.2), '#dfe7ea'), painted(leaper(0.35, 0.25, 3.6), '#dfe7ea'),
  ])!, true);
  waterSet(whales, mergeGeometries([
    painted(new THREE.SphereGeometry(0.5, 10, 6).scale(1.5, 0.28, 0.6).translate(0, 0.02, 0), '#2f3a42'),
    painted(new THREE.ConeGeometry(0.22, 0.12, 3).rotateX(Math.PI / 2).scale(1.6, 1, 0.5).translate(-0.95, 0.06, 0), '#2f3a42'),
    painted(new THREE.ConeGeometry(0.08, 0.45, 6).translate(0.45, 0.32, 0), '#e8f2f4'),
    painted(new THREE.RingGeometry(0.85, 0.9, 28).rotateX(-Math.PI / 2), '#c9e3e8'),
  ])!);

  // Ruins: a fallen trilithon and a broken column. Hidden once explored (see hideRuins).
  const ruinIdx: number[] = [];
  map.deposits.forEach((d, i) => { if (d.kind === DepositKind.Ruins) ruinIdx.push(i); });
  if (ruinIdx.length) {
    const STONE = '#cfc4ad', DARKSTONE = '#a99f8a';
    const geo = mergeGeometries([
      painted(new THREE.BoxGeometry(1.2, 0.06, 1.0).translate(0, 0.03, 0), '#9a8f7a'),
      painted(new THREE.BoxGeometry(0.18, 0.62, 0.2).translate(-0.3, 0.34, -0.1), STONE),
      painted(new THREE.BoxGeometry(0.18, 0.62, 0.2).translate(0.22, 0.34, -0.1), STONE),
      painted(new THREE.BoxGeometry(0.78, 0.14, 0.24).translate(-0.04, 0.72, -0.1), DARKSTONE),
      painted(new THREE.CylinderGeometry(0.09, 0.1, 0.34, 8).translate(0.38, 0.2, 0.28), STONE),
      painted(new THREE.CylinderGeometry(0.09, 0.09, 0.5, 8).rotateZ(Math.PI / 2).rotateY(0.6).translate(-0.25, 0.1, 0.3), DARKSTONE),
    ])!;
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), ruinIdx.length);
    ruinIdx.forEach((di, i) => {
      const d = map.deposits[di];
      const px = d.x + 0.5, pz = d.y + 0.5;
      q.setFromEuler(e.set(0, hash2(d.x, d.y, 44) * Math.PI * 2, 0));
      m.compose(v.set(px, sampleHeight(map, px, pz), pz), q, sc.set(1, 1, 1));
      mesh.setMatrixAt(i, m);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'ruins';
    mesh.userData.depositIndex = ruinIdx;
    group.add(mesh);
  }
  return group;
}

/** Hide explored ruins (deposit indices). */
export function hideRuins(root: THREE.Object3D, taken: Iterable<number>) {
  const mesh = root.getObjectByName('ruins') as THREE.InstancedMesh | undefined;
  if (!mesh) return;
  const idx = mesh.userData.depositIndex as number[];
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  let changed = false;
  for (const t of taken) {
    const i = idx.indexOf(t);
    if (i < 0) continue;
    mesh.setMatrixAt(i, zero);
    changed = true;
  }
  if (changed) mesh.instanceMatrix.needsUpdate = true;
}

/** Tree instances by tile, with their canopy radius, so buildings can clear trees that overhang them. */
class Clearing {
  private byTile = new Map<number, [THREE.InstancedMesh, number, number, number, number][]>();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(private size: number) {}

  register = (mesh: THREE.InstancedMesh, i: number, x: number, z: number, r: number) => {
    const k = Math.floor(z) * this.size + Math.floor(x);
    let entries = this.byTile.get(k);
    if (!entries) { entries = []; this.byTile.set(k, entries); }
    entries.push([mesh, i, x, z, r]);
  };

  clear(x0: number, y0: number, x1: number, y1: number) {
    for (let ty = y0 - 2; ty <= y1 + 2; ty++) for (let tx = x0 - 2; tx <= x1 + 2; tx++) {
      const entries = this.byTile.get(ty * this.size + tx);
      if (!entries) continue;
      for (const [mesh, i, x, z, r] of entries) {
        const dx = Math.max(x0 - x, 0, x - (x1 + 1)), dz = Math.max(y0 - z, 0, z - (y1 + 1));
        if (dx * dx + dz * dz >= r * r) continue;
        mesh.setMatrixAt(i, this.zero);
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
}
