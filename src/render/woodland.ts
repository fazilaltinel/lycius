import * as THREE from 'three';
import { Terrain, type Climate } from '../data/terrain';
import type { MapData } from '../sim/mapgen';
import { hash2 } from '../sim/rng';
import { climateLook } from './climate';
import { detailTile } from './surfaces';

type Point = [number, number, number];
type Register = (mesh: THREE.InstancedMesh, index: number, x: number, z: number, radius: number) => void;
type Height = (map: MapData, x: number, z: number) => number;
interface Tree { x: number; y: number; z: number; width: number; height: number; angle: number; tint: number }

let leaves: THREE.DataTexture | undefined;

// Two 128-square masks, one for leafy twigs and one for sprays of needles.
// Store leaf brightness separately from coverage so mipmaps keep the silhouettes soft.
function foliage() {
  if (leaves) return leaves;
  const pixels = new Uint8Array(256 * 128 * 2);
  function stroke(x: number, y: number, dx: number, dy: number, radius: number, light: number) {
    const len = Math.max(1, Math.ceil(Math.hypot(dx, dy)));
    for (let i = 0; i <= len; i++) {
      const u = i / len, cx = x + u * dx, cy = y + u * dy;
      const r = .63 + radius * Math.sin(u * Math.PI);
      for (let a = Math.floor(cx - r); a <= cx + r; a++) for (let b = Math.floor(cy - r); b <= cy + r; b++) {
        if ((a - cx) ** 2 + (b - cy) ** 2 > r * r || b < 2 || b > 125 || (a & 127) < 2 || (a & 127) > 125) continue;
        const p = (b * 256 + a) * 2;
        pixels[p] = light;
        pixels[p + 1] = 255;
      }
    }
  }
  for (const pine of [false, true]) {
    const x = pine ? 192 : 64;
    stroke(x, 3, 0, 107, 1.8, 72);
    for (let i = 0; i < 34; i++) {
      const f = i / 34, sign = i % 2 ? 1 : -1;
      const reach = pine ? 46 - f * 38 : 49 * Math.sqrt(1 - (f * 1.83 - .86) ** 2);
      const dx = sign * reach * (.49 + hash2(i, 1, 37) * .58);
      const y = 6 + f * 98, dy = (pine ? 29 : 21) * (1 - .47 * f);
      stroke(x, y, dx, dy, .34, 86);
      for (let j = 0; j < 17; j++) {
        const t = .06 + .94 * hash2(i, j, 4);
        const angle = Math.atan2(dy, dx) + (hash2(i, j, 1) - .5) * 3.23;
        const length = 5 + hash2(i, j, 2) * (pine ? 11 : 8);
        const light = 46 + 48 * t + 156 * hash2(i, j, 3);
        stroke(x + dx * t, y + dy * t, Math.cos(angle) * length, Math.sin(angle) * length, pine ? .19 : 1.78, light);
      }
    }
  }
  leaves = new THREE.DataTexture(pixels, 256, 128, THREE.RGFormat);
  leaves.magFilter = THREE.LinearFilter;
  leaves.minFilter = THREE.LinearMipmapLinearFilter;
  leaves.generateMipmaps = leaves.needsUpdate = true;
  return leaves;
}

// Tapered wood and bowed sprays share a buffer. Negative U distinguishes bark.
class Branches {
  constructor(private distant: boolean) {}

  positions: number[] = [];
  normals: number[] = [];
  uv: number[] = [];
  index: number[] = [];

  vertex(p: Point, nx: number, ny: number, nz: number, u: number, v: number) {
    this.positions.push(...p);
    this.normals.push(nx, ny, nz);
    this.uv.push(u, v);
  }

  limb(a: Point, b: Point, width: number, tip: number, sides = 4) {
    const base = this.positions.length / 3;
    const axis = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const right = new THREE.Vector3(0, 0, 1).cross(axis).normalize();
    const up = axis.clone().cross(right);
    for (let i = 0; i < sides; i++) {
      const angle = i * Math.PI * 2 / sides;
      const n = right.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
      for (const p of [a, b]) {
        const r = p === a ? width : tip;
        this.vertex([p[0] + n.x * r, p[1] + n.y * r, p[2] + n.z * r], n.x, n.y, n.z, -1, 0);
      }
      const l = base + 2 * i, r = base + 2 * ((i + 1) % sides);
      this.index.push(l, r, l + 1, l + 1, r, r + 1);
    }
  }

  spray(p: Point, angle: number, radius: number, width: number, rise: number, pine: boolean) {
    const base = this.positions.length / 3, x = Math.cos(angle), z = Math.sin(angle);
    const step = this.distant ? 2 : 1;
    for (let j = 0; j <= 2; j += step) for (const side of [-1, 1]) {
      const t = .5 * j, w = width * side * (j === 0 ? .62 : 1);
      const y = p[1] + rise * t + (j === 1 ? .076 : 0);
      this.vertex([p[0] + x * radius * t - z * w, y, p[2] + z * radius * t + x * w],
        x * .52 - z * w, .65 + .29 * t, z * .52 + x * w, (pine ? .75 : .25) + .245 * side, .01 + .98 * t);
    }
    for (let i = base; i < base + 4 / step; i += 2) this.index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  }

  bake() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.index);
    g.computeBoundingBox();
    return g;
  }
}

const shapes: THREE.BufferGeometry[] = [];

function treeShape(kind: number, distant = false) {
  const key = kind * 2 + Number(distant);
  if (shapes[key]) return shapes[key];
  const b = new Branches(distant);
  const pine = kind >= 3;
  const fork: Point = [pine ? 0 : -.058, .65, .024];
  const top: Point = [.035, pine ? 2.1 : 1.65, -.04];
  b.limb([0, -.11, 0], fork, .094, .056, 7);
  b.limb(fork, top, .058, .012, 6);
  if (!distant) for (let i = 0; i < 5; i++) {
    const a = 1.257 * i;
    b.limb([0, .23, 0], [.19 * Math.cos(a), -.047, .19 * Math.sin(a)], .047, .026);
  }
  if (pine) {
    for (let i = 0; i < 57; i++) {
      const u = i / 57, angle = i * 2.4 + .24 * hash2(i, kind, 2);
      const r = (.73 - .58 * u) * (.73 + hash2(i, kind, 3) * .41);
      const p: Point = [.03 * u, .58 + 1.48 * u, -.04 * u];
      const rise = (kind === 3 ? -.21 : -.1) + .29 * u * u + .28 * (hash2(i, kind, 4) - .5);
      if (!distant && i < 22) b.limb(p, [p[0] + .7 * r * Math.cos(angle), p[1] + .65 * rise, p[2] + .7 * r * Math.sin(angle)], .024, .006, 3);
      b.spray(p, angle, r, .12 + r * .48, rise, true);
    }
    for (let i = 0; i < 5; i++) b.spray([.03, 1.89, -.04], i * 1.26, .09, .106, .37, true);
  } else {
    for (let i = 0; i < 10; i++) {
      const angle = i * 2.399, u = i / 10;
      const r = (.38 - .19 * u) * (.78 + hash2(i, kind, 62) * .48);
      const x = r * Math.cos(angle), z = r * Math.sin(angle);
      const p: Point = [x, .87 + u * .75 + hash2(i, kind, 63) * .21, z];
      const elbow: Point = [x * .78, p[1] - .26, z * .78];
      if (!distant) {
        b.limb([fork[0] * (1 - u), .49 + u * .86, 0], elbow, .042, .026);
        b.limb(elbow, p, .026, .011);
      }
      for (let j = 0; j < 7; j++) {
        const a = angle + j * .898 + .67 * hash2(i, j, kind + 29);
        const spread = .29 + .19 * hash2(i, j, kind);
        b.spray(p, a, spread, .275, .13 + .29 * Math.cos(a - angle + 2) + .12 * u + .14 * hash2(i, j, kind + 21), false);
      }
    }
  }
  return shapes[key] = b.bake();
}

function canopy(climate: Climate, wind: { value: number }) {
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.customProgramCacheKey = () => 'woodland';
  mat.onBeforeCompile = shader => {
    shader.uniforms.leafMap = { value: foliage() };
    shader.uniforms.bark = { value: detailTile() };
    shader.uniforms.wind = wind;
    shader.uniforms.winter = { value: climate === 'snow' ? 1 : 0 };
    shader.vertexShader = 'varying vec3 vTree; varying vec2 vLeaf; uniform float wind;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vTree = position;
        vLeaf = uv;
        vec2 site = instanceMatrix[3].xz;
        float gust = sin(wind * 1.46 + dot(site, vec2(.44,.28)));
        float flutter = sin(3.7 * wind + position.y * 5. + dot(site, vec2(.87,.52)));
        float sway = gust * .041 + flutter * .008;
        transformed += vec3(instanceMatrix[0].x, 0., instanceMatrix[2].x) * sway * smoothstep(.22, 2.1, position.y);
      `);
    shader.fragmentShader = 'varying vec3 vTree; varying vec2 vLeaf; uniform sampler2D leafMap, bark; uniform float winter;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 sprig = texture2D(leafMap, vLeaf).rg;
        float grain = texture2D(bark, vec2((vTree.x + vTree.z) * 1.8, vTree.y * .24)).r;
        if (vLeaf.x < 0.) {
          diffuseColor.rgb = vec3(.125,.072,.038) * (.55 + grain * .87) * smoothstep(-.15,.27,vTree.y);
        } else {
          if (sprig.g < .32) discard;
          float sun = smoothstep(.42,2.15,vTree.y);
          float light = sprig.r / max(.32, sprig.g);
          diffuseColor.rgb *= (.47 + .91 * sun) * (.17 + 1.31 * light) * (.71 + .57 * grain);
          diffuseColor.rgb += vec3(.036,.027,.002) * sun * light;
          float frost = smoothstep(.52,.91, light * .57 + sun * .23 + grain * .33);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.68,.76,.83), winter * frost * .89);
        }
      `).replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('normal *= faceDirection;', ''));
  };
  return mat;
}

/** Group related species in groves, with a smaller generation growing along the margins. */
export function woodland(map: MapData, height: Height, register: Register, wind: { value: number }) {
  const group = new THREE.Group();
  group.name = 'Woodland';
  const size = map.size, look = climateLook(map.climate);
  const span = 22, across = Math.ceil(size / span);
  const chunks = new Map<number, Tree[][]>();
  const batches: { mesh: THREE.InstancedMesh; near: THREE.BufferGeometry; far: THREE.BufferGeometry }[] = [];
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const i = z * size + x;
    if (!map.forest[i]) continue;
    const interior = x > 0 && z > 0 && x < size - 1 && z < size - 1 &&
      map.forest[i - 1] && map.forest[i + 1] && map.forest[i - size] && map.forest[i + size];
    const key = Math.floor(z / span) * across + Math.floor(x / span);
    let lists = chunks.get(key);
    if (!lists) { lists = [[], [], [], [], []]; chunks.set(key, lists); }
    const grove = hash2(x >> 2, z >> 2, map.seed);
    const pine = map.terrain[i] === Terrain.Hill || hash2(x, z, 13) < look.pines + (grove - .5) * .53;
    const kind = pine ? 3 + Number(grove > .5) : Math.floor(hash2(x, z, 23) * 3);
    const tx = trunkOffset(x, z, 11), tz = trunkOffset(x, z, 12);
    const pair = !interior && hash2(x, z, 25) < .23;
    for (let j = 0; j < (pair ? 2 : 1); j++) {
      const px = x + (j ? (tx > .5 ? .09 : .91) : tx);
      const pz = z + (j ? (tz > .5 ? .09 : .91) : tz);
      const scale = j ? .46 : (interior ? .93 : .75) + .32 * hash2(x, z, 14);
      const width = scale * (.87 + hash2(x, z, 15) * .25) * (map.climate === 'arid' ? 1.14 : 1);
      lists[kind].push({ x: px, y: height(map, px, pz), z: pz, width,
        height: scale * (map.climate === 'arid' ? .74 : 1), angle: hash2(x, z, 9 + j) * 6.28,
        tint: .53 * grove + .47 * hash2(x, z, 39) });
    }
  }
  const mat = canopy(map.climate, wind);
  const proxyGeo = new THREE.IcosahedronGeometry(1, 0);
  const proxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  for (const lists of chunks.values()) {
    const proxy = new THREE.InstancedMesh(proxyGeo, proxyMat, lists.reduce((n, list) => n + list.length, 0));
    proxy.name = 'Crown shadows';
    proxy.castShadow = true;
    proxy.userData.noFog = true;
    group.add(proxy);
    let n = 0;
    lists.forEach((list, kind) => {
      if (!list.length) return;
      const pine = kind >= 3;
      const mesh = new THREE.InstancedMesh(treeShape(kind), mat, list.length);
      mesh.name = pine ? 'Pines' : 'Broadleaves';
      mesh.receiveShadow = true;
      const low = new THREE.Color(pine ? '#244f3b' : '#406234');
      const high = new THREE.Color(map.climate === 'arid' ? '#ac9f4e' : pine ? '#5d7840' : '#819539');
      list.forEach((t, i) => {
        const c = Math.cos(t.angle) * t.width, s = Math.sin(t.angle) * t.width;
        matrix.set(c,0,s,t.x, 0,t.height,0,t.y, -s,0,c,t.z, 0,0,0,1);
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color.copy(low).lerp(high, t.tint));
        const r = (pine ? .59 : .73) * t.width;
        register(mesh, i, t.x, t.z, r);
        matrix.makeScale(r, (pine ? .99 : .74) * t.height, r).setPosition(t.x, t.y + 1.27 * t.height, t.z);
        proxy.setMatrixAt(n, matrix);
        register(proxy, n++, t.x, t.z, r);
      });
      mesh.computeBoundingSphere();
      batches.push({ mesh, near: mesh.geometry, far: treeShape(kind, true) });
      group.add(mesh);
    });
  }
  // Keep the outer sprays and instance transforms identical at both distances.
  // Separate thresholds avoid flicker when the camera rests near a boundary.
  function update(camera: THREE.Camera, seconds: number) {
    wind.value = seconds;
    for (const { mesh, near, far } of batches) {
      const d2 = camera.position.distanceToSquared(mesh.boundingSphere!.center);
      if (d2 > 64 * 64) mesh.geometry = far;
      else if (d2 < 56 * 56) mesh.geometry = near;
    }
  }
  return { group, update };
}

/** The main trunk position is shared with workers facing a forest edge. */
function trunkOffset(x: number, z: number, axis: 11 | 12) {
  return .18 + .64 * hash2(x, z, axis);
}

/** Face the closest trunk within reach, falling back to the camp on open ground. */
export function forestHeading(map: MapData, x: number, z: number, fallback: number) {
  let best = 1.7 ** 2, angle = fallback;
  const tx = Math.floor(x), tz = Math.floor(z);
  for (let j = Math.max(0, tz - 1); j <= Math.min(tz + 1, map.size - 1); j++) {
    for (let i = Math.max(0, tx - 1); i <= Math.min(tx + 1, map.size - 1); i++) {
      if (!map.forest[j * map.size + i]) continue;
      const dx = x - i - trunkOffset(i, j, 11), dz = z - j - trunkOffset(i, j, 12);
      const d = dx * dx + dz * dz;
      if (d < best) { best = d; angle = Math.atan2(dx, dz); }
    }
  }
  return angle;
}
