import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
// Models ship meshopt-compressed (scripts/compress-models.mjs).
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import MANIFEST from './models.json';

/**
 * Kenney CC0 model library. Each glTF is baked once at load time into flat,
 * non-indexed geometry with vertex colours (sampled from the pack's palette
 * texture), so models merge into our instanced meshes like hand-built parts.
 * Accent-coloured triangles such as sails are split off as the team-colour part.
 */
export interface Baked {
  neutral: THREE.BufferGeometry | null;
  team: THREE.BufferGeometry | null;
  box: THREE.Box3;
}

const library = new Map<string, Baked>();
let ready = false;

export const assetsReady = () => ready;

/** Is this colour a team accent? (per pack) */
function isAccent(pack: string, name: string, c: THREE.Color): boolean {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const hue = hsl.h * 360;
  if (pack === 'castle-kit') return hue > 205 && hue < 255 && hsl.s > 0.25; // the kit's blue roofs and banners
  if (pack === 'pirate-kit') return name.startsWith('ship') && hsl.l > 0.5 && hsl.s < 0.3; // sails in team colour, as in RoN
  return false;
}

/** Quaternius tanks come in bright toy colours: repaint them as army vehicles. */
const TANK_PAINT: Record<string, string> = { Main: '#5d6648', Main_Dark: '#40472f', Main_Details: '#33342f', Wheels: '#262725' };

/** Zsky vehicles: yellow bodywork repainted army olive. */
const ZSKY_PAINT: Record<string, string> = { DarkYellow_Aircraft: '#5d6648', Yellow_LightTank: '#5d6648' };

/** Poly Pizza models (various authors): per-model repaints and team parts. */
const PP_PAINT: Record<string, string> = { 'flyingwing/mat21': '#3b3e42' };
/** The field gun comes in toy teal and orange: wood carriage, dark wheels, bronze barrel. */
function fieldGunPaint(c: THREE.Color): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const h = hsl.h * 360;
  if (h > 150 && h < 200 && hsl.s > 0.2) return new THREE.Color('#5f5038');
  if (h > 15 && h < 50 && hsl.s > 0.3) return new THREE.Color('#4a3a2a');
  if (hsl.l > 0.7) return new THREE.Color('#8c7a52');
  return c;
}

function ppTeam(name: string, mat: string, c: THREE.Color): boolean {
  if (/^Red/.test(mat)) return true; // Zsky turrets: red trim
  if (name === 'jet') return mat === '78909C';
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const red = (hsl.h < 0.04 || hsl.h > 0.95) && hsl.s > 0.45;
  const blue = hsl.h > 0.55 && hsl.h < 0.7 && hsl.s > 0.35;
  if (name === 'longship') return blue; // striped sail
  return (name === 'biplane' || name === 'fighter' || name === 'destroyer' || name === 'cruiser' || name === 'drakkar' || name === 'bomber') && red;
}

function sampler(tex: THREE.Texture | null): ((u: number, v: number) => THREE.Color) | null {
  const img = tex?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img || !img.width) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, img.width, img.height).data;
  const flip = tex!.flipY;
  return (u: number, v: number) => {
    const x = Math.min(img.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * img.width)));
    const vv = v - Math.floor(v);
    const y = Math.min(img.height - 1, Math.max(0, Math.floor((flip ? 1 - vv : vv) * img.height)));
    const i = (y * img.width + x) * 4;
    return new THREE.Color().setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
  };
}

function bake(pack: string, name: string, root: THREE.Object3D): Baked {
  root.updateMatrixWorld(true);
  const neutral = { p: [] as number[], n: [] as number[], c: [] as number[] };
  const team = { p: [] as number[], n: [] as number[] };
  const samplers = new Map<THREE.Texture, ReturnType<typeof sampler>>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: geo.attributes.position.count, materialIndex: 0 }];
    const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    for (const g of groups) {
      const mat = mats[g.materialIndex ?? 0] as THREE.MeshStandardMaterial;
      const paint = pack === 'q/tanks' ? TANK_PAINT[mat.name] : pack === 'zsky' ? ZSKY_PAINT[mat.name]
        : pack === 'pp' ? PP_PAINT[`${name}/${mat.name}`] ?? (/^Yellow/.test(mat.name) ? '#5d6648' : undefined) : undefined;
      const base = paint ? new THREE.Color(paint) : mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
      let sample: ReturnType<typeof sampler> = null;
      if (mat.map) {
        if (!samplers.has(mat.map)) samplers.set(mat.map, sampler(mat.map));
        sample = samplers.get(mat.map)!;
      }
      for (let t = g.start; t < g.start + g.count; t += 3) {
        // One colour per triangle (the palette textures are flat swatches).
        let col = base.clone();
        if (sample && uv) {
          const u = (uv.getX(t) + uv.getX(t + 1) + uv.getX(t + 2)) / 3;
          const v = (uv.getY(t) + uv.getY(t + 1) + uv.getY(t + 2)) / 3;
          col = sample(u, v).multiply(base);
        }
        if (pack === 'pp' && name === 'fieldgun') col = fieldGunPaint(col);
        if (pack === 'pp' && name === 'bomber') { const hsl = { h: 0, s: 0, l: 0 }; col.getHSL(hsl); if (hsl.s < 0.15 && hsl.l > 0.5) col = new THREE.Color('#5d6648'); }
        if (pack === 'pp' && name === 'howitzer') { const l = col.r * 0.3 + col.g * 0.59 + col.b * 0.11; if (l > 0.25) col = new THREE.Color('#5d6648').multiplyScalar(0.8 + l * 0.4); }
        const toTeam = isAccent(pack, name, col) || (pack === 'q/tanks' && mat.name === 'Main_Light')
          || (pack === 'zsky' && /^(Orange|Red|DarkRed|DarkBlue|Yellow_SuperTank|Yellow_LightTank)/.test(mat.name))
          || (pack === 'pp' && ppTeam(name, mat.name, col));
        for (let k = 0; k < 3; k++) {
          const i = t + k;
          if (toTeam) {
            team.p.push(pos.getX(i), pos.getY(i), pos.getZ(i));
            team.n.push(nor.getX(i), nor.getY(i), nor.getZ(i));
          } else {
            neutral.p.push(pos.getX(i), pos.getY(i), pos.getZ(i));
            neutral.n.push(nor.getX(i), nor.getY(i), nor.getZ(i));
            neutral.c.push(col.r, col.g, col.b);
          }
        }
      }
    }
  });
  const make = (p: number[], n: number[], c?: number[]) => {
    if (!p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((p.length / 3) * 2).fill(0), 2));
    if (c) g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
    return g;
  };
  const box = new THREE.Box3();
  const all = neutral.p.concat(team.p);
  for (let i = 0; i < all.length; i += 3) box.expandByPoint(new THREE.Vector3(all[i], all[i + 1], all[i + 2]));
  return { neutral: make(neutral.p, neutral.n, neutral.c), team: make(team.p, team.n), box };
}

/** Skinned, animated models kept whole (characters and their animation library). */
export const SKINNED: Record<string, string[]> = { 'q/animals': ['Horse'], 'q/chars': ['peasant', 'peasantF', 'ranger', 'anims', 'baseM', 'baseF', 'hairM', 'hairF'] };
const skinned = new Map<string, { scene: THREE.Object3D; clips: THREE.AnimationClip[] }>();
export const skinnedOf = (key: string) => skinned.get(key);

/** Load and bake every model in the manifest. Resolves even if some fail (callers fall back). */
export async function loadAssets(onProgress?: (done: number, total: number) => void): Promise<void> {
  if (ready) return;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const jobs: [string, string][] = [];
  for (const [pack, names] of Object.entries(MANIFEST)) for (const n of names) jobs.push([pack, n]);
  let done = 0;
  const sjobs: [string, string][] = [];
  for (const [pack, names] of Object.entries(SKINNED)) for (const n of names) sjobs.push([pack, n]);
  const all = jobs.length + sjobs.length;
  // Fetch everything at once: sequential batches left the network idle between them.
  await Promise.all([
    ...sjobs.map(async ([pack, name]) => {
      try {
        const gltf = await loader.loadAsync(`/models/${pack}/${name}.glb`);
        skinned.set(`${pack}/${name}`, { scene: gltf.scene, clips: gltf.animations });
      } catch (err) {
        console.warn(`model ${pack}/${name} failed to load`, err);
      }
      onProgress?.(++done, all);
    }),
    ...jobs.map(async ([pack, name]) => {
      try {
        const gltf = await loader.loadAsync(`/models/${pack}/${name}.glb`);
        library.set(`${pack}/${name}`, bake(pack, name, gltf.scene));
      } catch (err) {
        console.warn(`model ${pack}/${name} failed to load`, err);
      }
      onProgress?.(++done, all);
    }),
  ]);
  ready = true;
}


export interface Place {
  x?: number; y?: number; z?: number;
  /** Uniform scale, or [sx, sy, sz]. */
  s?: number | [number, number, number];
  /** Rotation about Y (radians). */
  ry?: number;
  /** Applied after the placement (for assemblies built in their own frame). */
  parent?: THREE.Matrix4;
}

/**
 * Add a library model, transformed, to neutral/team geometry lists.
 * Returns false if the model is not available (caller can fall back).
 */
export function put(neutral: THREE.BufferGeometry[], team: THREE.BufferGeometry[], key: string, at: Place = {}): boolean {
  const b = library.get(key);
  if (!b) return false;
  const m = new THREE.Matrix4();
  const s = at.s ?? 1;
  const sv = Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s);
  m.compose(new THREE.Vector3(at.x ?? 0, at.y ?? 0, at.z ?? 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.ry ?? 0), sv);
  if (at.parent) m.premultiply(at.parent);
  if (b.neutral) neutral.push(b.neutral.clone().applyMatrix4(m));
  if (b.team) team.push(b.team.clone().applyMatrix4(m));
  return true;
}

export const has = (key: string) => library.has(key);

/** A transform matrix (for Place.parent). */
export function frame(x = 0, y = 0, z = 0, s: number | [number, number, number] = 1, ry = 0): THREE.Matrix4 {
  const sv = Array.isArray(s) ? new THREE.Vector3(...s) : new THREE.Vector3(s, s, s);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), sv);
}

/**
 * Place a model scaled to fill a w×h×d box (non-uniformly), centred on x,z
 * with its base at y. Pass h = 0 to scale height with the footprint, or
 * h < 0 to keep the model's proportions and fit it inside w×d.
 */
export function fit(neutral: THREE.BufferGeometry[], team: THREE.BufferGeometry[], key: string,
  x: number, z: number, w: number, h: number, d: number, ry = 0, y = 0, parent?: THREE.Matrix4): boolean {
  const b = library.get(key);
  if (!b) return false;
  const size = b.box.getSize(new THREE.Vector3());
  let sx = w / size.x, sz = d / size.z;
  // h > 0: exact height; h = 0: height follows the footprint; h < 0: uniform scale that fits w×d.
  if (h < 0) sx = sz = Math.min(sx, sz);
  const sy = h > 0 ? h / size.y : (sx + sz) / 2;
  const cx = (b.box.min.x + b.box.max.x) / 2, cz = (b.box.min.z + b.box.max.z) / 2;
  const inner = new THREE.Matrix4().makeTranslation(-cx, -b.box.min.y, -cz);
  const m = frame(x, y, z, 1, ry).multiply(new THREE.Matrix4().makeScale(sx, sy, sz)).multiply(inner);
  if (parent) m.premultiply(parent);
  if (b.neutral) neutral.push(b.neutral.clone().applyMatrix4(m));
  if (b.team) team.push(b.team.clone().applyMatrix4(m));
  return true;
}

export const boxOf = (key: string) => library.get(key)?.box;
