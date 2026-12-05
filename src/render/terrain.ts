import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { geometryOf, texturedOf } from './assets';
import { DepositKind, SEA_LEVEL, Terrain } from '../data/terrain';
import { MapData } from '../sim/mapgen';
import { hash2 } from '../sim/rng';
import { fbm } from '../sim/noise';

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

export function buildTerrain(map: MapData): THREE.Group {
  const group = new THREE.Group();
  const s = map.size;

  // --- ground mesh: one vertex per tile corner, colors blended from 4 tiles
  const geo = new THREE.BufferGeometry();
  const vcount = (s + 1) * (s + 1);
  const pos = new Float32Array(vcount * 3);
  const col = new Float32Array(vcount * 3);
  const tmp = new THREE.Color();
  const acc = new THREE.Color();
  const snow = new THREE.Color('#e9e7ef');
  const forestTint = new THREE.Color('#4f7a3a');
  const lush = new THREE.Color('#5f9a3e');
  const dry = new THREE.Color('#b3a866');
  const rock = new THREE.Color('#8b806d');
  for (let vy = 0; vy <= s; vy++) {
    for (let vx = 0; vx <= s; vx++) {
      let hs = 0;
      let n = 0;
      acc.setRGB(0, 0, 0);
      let forestN = 0;
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = -1; dx <= 0; dx++) {
          const tx = vx + dx;
          const ty = vy + dy;
          if (tx < 0 || ty < 0 || tx >= s || ty >= s) continue;
          const i = ty * s + tx;
          hs += Math.max(map.height[i], SEA_LEVEL - 14);
          tmp.set(TERRAIN_COLORS[map.terrain[i]]);
          acc.r += tmp.r; acc.g += tmp.g; acc.b += tmp.b;
          forestN += map.forest[i];
          n++;
        }
      }
      const h = hs / n;
      const vi = vy * (s + 1) + vx;
      pos[vi * 3] = vx;
      pos[vi * 3 + 1] = h * HEIGHT_SCALE;
      pos[vi * 3 + 2] = vy;
      acc.r /= n; acc.g /= n; acc.b /= n;
      if (forestN > 0) acc.lerp(forestTint, (forestN / n) * 0.55);
      // Painterly variation: broad patches of lush and dry grass.
      const patch = fbm(vx / 14, vy / 14, 991, 3) - 0.5;
      if (patch > 0) acc.lerp(lush, Math.min(0.35, patch * 1.2));
      else acc.lerp(dry, Math.min(0.3, -patch * 1.0));
      // Steep ground shows bare rock.
      const slope = Math.abs(vertexRaw(map, vx + 1, vy) - vertexRaw(map, vx - 1, vy)) + Math.abs(vertexRaw(map, vx, vy + 1) - vertexRaw(map, vx, vy - 1));
      if (slope > 14 && h > SEA_LEVEL + 4) acc.lerp(rock, Math.min(0.75, (slope - 14) / 30));
      if (h > 205) acc.lerp(snow, Math.min(1, (h - 205) / 30));
      // subtle per-vertex variation so large fields don't look flat
      const jitter = (hash2(vx, vy, 77) - 0.5) * 0.06;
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
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  const ground = new THREE.Mesh(
    geo,
    new THREE.MeshLambertMaterial({ vertexColors: true }),
  );
  ground.receiveShadow = true;
  ground.name = 'ground';
  group.add(ground);

  // --- water plane
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(s + 40, s + 40),
    new THREE.MeshPhongMaterial({
      color: '#4c7fa8',
      transparent: true,
      opacity: 0.78,
      shininess: 90,
      specular: new THREE.Color('#9ccbf0'),
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(s / 2, WATER_Y, s / 2);
  water.name = 'water';
  group.add(water);

  group.add(buildForests(map));
  group.add(buildDecor(map));
  group.add(buildDeposits(map));
  return group;
}

const BROADLEAF = ['nature-kit/tree_default', 'nature-kit/tree_oak', 'nature-kit/tree_detailed', 'nature-kit/tree_fat'];
const CONIFER = ['nature-kit/tree_pineTallA', 'nature-kit/tree_pineRoundA', 'nature-kit/tree_pineDefaultA', 'nature-kit/tree_cone'];

const Q_BROADLEAF = ['q/nature/CommonTree_1', 'q/nature/CommonTree_2', 'q/nature/CommonTree_3', 'q/nature/CommonTree_5'];
const Q_CONIFER = ['q/nature/Pine_1', 'q/nature/Pine_2', 'q/nature/Pine_4', 'q/nature/Pine_5'];
const FOREST_CHUNK = 16;

/**
 * Forests from the Quaternius nature kit (textured, alpha-tested leaves).
 * One tree per forest tile, grouped in map chunks so off-screen chunks are
 * culled; each chunk holds one instanced mesh per tree model and material.
 */
function texturedForest(trees: { x: number; y: number; z: number; sc: number; pine: boolean }[], size: number): THREE.Group | null {
  treesByTile.clear();
  treeMapSize = size;
  const models = [...Q_BROADLEAF, ...Q_CONIFER].map((k) => texturedOf(k));
  if (models.some((m) => !m)) return null;
  const heights = models.map((parts) => {
    const box = new THREE.Box3();
    for (const p of parts!) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox!); }
    return box.max.y - box.min.y;
  });
  const chunks = Math.ceil(size / FOREST_CHUNK);
  const buckets = new Map<number, (typeof trees)[]>();
  for (const t of trees) {
    // Half the trees of the old two-per-tile layout: these models are much denser.
    if (hash2(Math.floor(t.x * 13), Math.floor(t.z * 7), 23) < 0.2) continue;
    const c = Math.min(chunks - 1, Math.floor(t.z / FOREST_CHUNK)) * chunks + Math.min(chunks - 1, Math.floor(t.x / FOREST_CHUNK));
    let b = buckets.get(c);
    if (!b) { b = models.map(() => []); buckets.set(c, b); }
    const v = Math.floor(hash2(Math.floor(t.x * 13), Math.floor(t.z * 7), 21) * 4);
    b[(t.pine ? 4 : 0) + v].push(t);
  }
  const group = new THREE.Group();
  const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3(), sc = new THREE.Vector3(), shade = new THREE.Color();
  // Shadows come from cheap stand-ins (a canopy blob and trunk), not the leaf cards:
  // the shadow pass would otherwise draw every tree under the sun's wide frustum.
  const proxyGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.06, 0.08, 0.7, 5).translate(0, 0.35, 0),
    new THREE.IcosahedronGeometry(0.5, 0).scale(1, 1.25, 1).translate(0, 1.2, 0),
  ].map((g) => g.toNonIndexed()))!;
  const proxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  for (const lists of buckets.values()) {
    const all = lists.flat();
    const proxy = new THREE.InstancedMesh(proxyGeo, proxyMat, all.length);
    all.forEach((t, i) => {
      mat4.compose(v.set(t.x, t.y, t.z), q.identity(), sc.set(t.sc, t.sc, t.sc));
      proxy.setMatrixAt(i, mat4);
    });
    all.forEach((t, i) => registerTree(proxy, i, t.x, t.z, 0.5 * t.sc));
    proxy.computeBoundingSphere();
    proxy.castShadow = true;
    proxy.userData.noFog = true;
    group.add(proxy);
    lists.forEach((list, b) => {
      if (!list.length) return;
      const target = b < 4 ? 1.9 : 2.0; // world height of a full-grown tree
      for (const part of models[b]!) {
        const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
        list.forEach((t, i) => {
          q.setFromAxisAngle(up, t.x * 7.1 + t.z);
          const s = (target / heights[b]) * t.sc;
          mat4.compose(v.set(t.x, t.y - 0.03, t.z), q, sc.set(s, s, s));
          mesh.setMatrixAt(i, mat4);
          mesh.setColorAt(i, shade.setHSL(0, 0, 0.88 + (t.sc - 0.75) * 0.4));
          registerTree(mesh, i, t.x, t.z, 0.5 * t.sc);
        });
        mesh.computeBoundingSphere();
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    });
  }
  return group;
}

/** Forests from the Kenney nature kit: one instanced mesh per tree model. */
function kitForest(trees: { x: number; y: number; z: number; sc: number; pine: boolean }[]): THREE.Group | null {
  const geos = [...BROADLEAF, ...CONIFER].map((k) => geometryOf(k));
  if (geos.some((g) => !g)) return null;
  const buckets: (typeof trees)[] = geos.map(() => []);
  for (const t of trees) {
    const v = Math.floor(hash2(Math.floor(t.x * 13), Math.floor(t.z * 7), 21) * 4);
    buckets[(t.pine ? 4 : 0) + v].push(t);
  }
  const group = new THREE.Group();
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3(), sc = new THREE.Vector3(), shade = new THREE.Color();
  buckets.forEach((list, b) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geos[b]!, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), list.length);
    const wide = b < 4 ? 1.35 : 1.6; // Kenney trees are slimmer than our forest tiles
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.x * 7.1 + t.z);
      const s = t.sc * 1.05;
      m.compose(v.set(t.x, t.y - 0.02, t.z), q, sc.set(s * wide, s, s * wide));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, shade.setHSL(0, 0, 0.82 + (t.sc - 0.75) * 0.5));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}

function buildForests(map: MapData): THREE.Group {
  const s = map.size;
  const trees: { x: number; y: number; z: number; sc: number; pine: boolean }[] = [];
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      if (!map.forest[i]) continue;
      const per = 2;
      for (let t = 0; t < per; t++) {
        const jx = hash2(x * 3 + t, y, 11);
        const jy = hash2(x, y * 3 + t, 12);
        const px = x + 0.15 + jx * 0.7;
        const pz = y + 0.15 + jy * 0.7;
        const pine = map.terrain[i] === Terrain.Hill || hash2(x, y, 13) > 0.65;
        trees.push({ x: px, y: sampleHeight(map, px, pz), z: pz, sc: 0.75 + hash2(x, y, 14 + t) * 0.5, pine });
      }
    }
  }

  const kit = texturedForest(trees, map.size) ?? kitForest(trees);
  if (kit) return kit;
  const group = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.06, 0.09, 0.5, 5);
  trunkGeo.translate(0, 0.25, 0);
  const pineGeo = new THREE.ConeGeometry(0.42, 1.3, 6);
  pineGeo.translate(0, 1.05, 0);
  const leafGeo = new THREE.IcosahedronGeometry(0.48, 0);
  leafGeo.translate(0, 0.85, 0);

  const trunk = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#6b4f3a' }), trees.length);
  const pines = trees.filter((t) => t.pine);
  const leafs = trees.filter((t) => !t.pine);
  const pineMesh = new THREE.InstancedMesh(pineGeo, new THREE.MeshLambertMaterial({ color: '#3f6b3c', flatShading: true }), pines.length);
  const leafMesh = new THREE.InstancedMesh(leafGeo, new THREE.MeshLambertMaterial({ color: '#5d8d40', flatShading: true }), leafs.length);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const shade = new THREE.Color();
  trees.forEach((t, i) => {
    q.setFromAxisAngle(up, t.x * 7.1);
    m.compose(v.set(t.x, t.y, t.z), q, sc.set(t.sc, t.sc, t.sc));
    trunk.setMatrixAt(i, m);
  });
  pines.forEach((t, i) => {
    q.setFromAxisAngle(up, t.x * 7.1);
    m.compose(v.set(t.x, t.y, t.z), q, sc.set(t.sc, t.sc, t.sc));
    pineMesh.setMatrixAt(i, m);
    pineMesh.setColorAt(i, shade.setHSL(0, 0, 0.85 + (t.sc - 0.75) * 0.5));
  });
  leafs.forEach((t, i) => {
    q.setFromAxisAngle(up, t.z * 5.3);
    m.compose(v.set(t.x, t.y, t.z), q, sc.set(t.sc, t.sc * 1.1, t.sc));
    leafMesh.setMatrixAt(i, m);
    leafMesh.setColorAt(i, shade.setHSL(0, 0, 0.85 + (t.sc - 0.75) * 0.5));
  });
  for (const mesh of [trunk, pineMesh, leafMesh]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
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
  const ores = map.deposits.filter((d) => d.kind === DepositKind.Ore);
  const rares = map.deposits.filter((d) => d.kind !== DepositKind.Ore && d.kind !== DepositKind.Oil);
  const oils = map.deposits.filter((d) => d.kind === DepositKind.Oil);

  const rockGeo = new THREE.DodecahedronGeometry(0.35, 0);
  const rocks = new THREE.InstancedMesh(
    rockGeo,
    new THREE.MeshStandardMaterial({ color: '#7d8796', roughness: 0.6, metalness: 0.35, flatShading: true }),
    ores.length * 5,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  let k = 0;
  for (const d of ores) {
    for (let r = 0; r < 5; r++) {
      const px = d.x + 0.5 + (hash2(d.x, r, 21) - 0.5) * 1.6;
      const pz = d.y + 0.5 + (hash2(d.y, r, 22) - 0.5) * 1.6;
      const s = r === 0 ? 1.5 : 0.7 + hash2(d.x + r, d.y, 23) * 0.6;
      e.set(hash2(r, d.x, 1) * 3, hash2(r, d.y, 2) * 3, 0);
      q.setFromEuler(e);
      m.compose(v.set(px, sampleHeight(map, px, pz) + 0.1 * s, pz), q, sc.set(s, s * 0.8, s));
      rocks.setMatrixAt(k++, m);
    }
  }
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  group.add(rocks);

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
  group.add(oil);
  return group;
}

/** Instances of ground clutter per tile, so buildings can clear them. */
const decorByTile = new Map<number, [THREE.InstancedMesh, number][]>();

/**
 * Ground detail: occasional small clusters of rocks on open land (no grass tufts or
 * bushes). Kept off forests, deposits and start areas; buildings and roads clear
 * any they cover (see clearDecor).
 */
function buildDecor(map: MapData): THREE.Group {
  const s = map.size;
  decorByTile.clear();
  const group = new THREE.Group();
  const spots: { x: number; z: number; tile: number; sc: number; v: number }[] = [];
  for (let y = 2; y < s - 2; y++) for (let x = 2; x < s - 2; x++) {
    const i = y * s + x;
    const t = map.terrain[i];
    if (map.forest[i] || (t !== Terrain.Grass && t !== Terrain.Steppe && t !== Terrain.Hill)) continue;
    if (hash2(x, y, 401) > 0.0045) continue; // cluster centres are rare
    if (map.deposits.some((d) => Math.abs(d.x - x) <= 3 && Math.abs(d.y - y) <= 3)) continue;
    if (map.starts.some((st) => Math.abs(st.x - x) <= 7 && Math.abs(st.y - y) <= 7)) continue;
    const n = 2 + Math.floor(hash2(x, y, 402) * 3);
    for (let k = 0; k < n; k++) {
      const px = x + 0.5 + (hash2(x + k, y, 403) - 0.5) * 1.4, pz = y + 0.5 + (hash2(x, y + k, 404) - 0.5) * 1.4;
      const tx = Math.floor(px), tz = Math.floor(pz);
      if (map.forest[tz * s + tx]) continue;
      spots.push({ x: px, z: pz, tile: tz * s + tx, sc: k === 0 ? 0.28 : 0.13 + hash2(x, k, 405) * 0.12, v: Math.floor(hash2(k, y, 406) * 3) });
    }
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  for (let variant = 0; variant < 3; variant++) {
    const list = spots.filter((p) => p.v === variant);
    if (!list.length) continue;
    const parts = texturedOf(`q/nature/Rock_Medium_${variant + 1}`);
    const meshes = parts
      ? parts.map((p) => new THREE.InstancedMesh(p.geometry, p.material, list.length))
      : [new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0).scale(1.2, 0.6, 1), new THREE.MeshLambertMaterial({ color: '#8f8a80', flatShading: true }), list.length)];
    list.forEach((p, j) => {
      q.setFromAxisAngle(up, p.x * 13.7);
      m.compose(v3.set(p.x, sampleHeight(map, p.x, p.z) - 0.02, p.z), q, sc.set(p.sc, p.sc, p.sc));
      for (const mesh of meshes) {
        mesh.setMatrixAt(j, m);
        (decorByTile.get(p.tile) ?? decorByTile.set(p.tile, []).get(p.tile)!).push([mesh, j]);
      }
    });
    for (const mesh of meshes) { mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh); }
  }
  return group;
}

/** Remove clutter from tiles covered by a building. */
/** Tree instances by tile, with their canopy radius, so buildings can clear trees that overhang them. */
const treesByTile = new Map<number, [THREE.InstancedMesh, number, number, number, number][]>();
let treeMapSize = 0;
function registerTree(mesh: THREE.InstancedMesh, i: number, x: number, z: number, r: number) {
  const k = Math.floor(z) * treeMapSize + Math.floor(x);
  (treesByTile.get(k) ?? treesByTile.set(k, []).get(k)!).push([mesh, i, x, z, r]);
}

/** Hide trees whose canopy reaches into a building's footprint (tiles x0..x1, y0..y1). */
export function clearTrees(x0: number, y0: number, x1: number, y1: number) {
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let ty = y0 - 1; ty <= y1 + 1; ty++) for (let tx = x0 - 1; tx <= x1 + 1; tx++) {
    for (const [mesh, i, x, z, r] of treesByTile.get(ty * treeMapSize + tx) ?? []) {
      const dx = Math.max(x0 - x, 0, x - (x1 + 1)), dz = Math.max(y0 - z, 0, z - (y1 + 1));
      if (dx * dx + dz * dz >= r * r) continue;
      mesh.setMatrixAt(i, zero);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

export function clearDecor(map: MapData, x0: number, y0: number, x1: number, y1: number) {
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    for (const [mesh, j] of decorByTile.get(y * map.size + x) ?? []) {
      mesh.setMatrixAt(j, zero);
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
