import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import MANIFEST from './models.json';

/**
 * Kenney CC0 model library. Each glTF is baked once at load time into flat,
 * non-indexed geometry with vertex colours (sampled from the pack's palette
 * texture), so models merge into our instanced meshes like hand-built parts.
 * Accent-coloured triangles (castle-kit blue roofs and flags, fantasy banners)
 * are split off as the team-colour part.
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

const SLATE = new THREE.Color('#5d6670');
/** Per-pack palette fixes (e.g. suburban green roofs become slate). */
function recolor(pack: string, name: string, c: THREE.Color): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const hue = hsl.h * 360;
  if (pack === 'nature-kit') {
    // The nature kit's flat colours are bright teal and salmon; pull them toward RoN greens and bark browns.
    if (hue > 80 && hue < 200) return new THREE.Color().setHSL((92 + (hue - 140) * 0.25) / 360, Math.max(0.45, Math.min(0.62, hsl.s)), hsl.l * 0.5);
    if (hue < 40 && hsl.s > 0.3) return new THREE.Color().setHSL(hsl.h, hsl.s * 0.6, hsl.l * 0.45);
    return c;
  }
  if (pack !== 'city-kit-suburban' || !name.startsWith('building')) return c;
  if (hue > 80 && hue < 180 && hsl.s > 0.2) return SLATE.clone().multiplyScalar(0.8 + hsl.l * 0.6);
  return c;
}

/** Fantasy town banners are team cloth whatever their colour. */
const TEAM_WHOLE = new Set(['fantasy-town-kit/banner-red', 'fantasy-town-kit/banner-green']);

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
  const whole = TEAM_WHOLE.has(`${pack}/${name}`);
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
      const base = mat.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
      let sample: ReturnType<typeof sampler> = null;
      if (mat.map) {
        if (!samplers.has(mat.map)) samplers.set(mat.map, sampler(mat.map));
        sample = samplers.get(mat.map)!;
      }
      for (let t = g.start; t < g.start + g.count; t += 3) {
        // One colour per triangle (the palette textures are flat swatches).
        let col = recolor(pack, name, base.clone());
        if (sample && uv) {
          const u = (uv.getX(t) + uv.getX(t + 1) + uv.getX(t + 2)) / 3;
          const v = (uv.getY(t) + uv.getY(t + 1) + uv.getY(t + 2)) / 3;
          col = recolor(pack, name, sample(u, v).multiply(base));
        }
        const toTeam = whole || isAccent(pack, name, col);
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

/** Load and bake every model in the manifest. Resolves even if some fail (callers fall back). */
export async function loadAssets(onProgress?: (done: number, total: number) => void): Promise<void> {
  if (ready) return;
  const loader = new GLTFLoader();
  const jobs: [string, string][] = [];
  for (const [pack, names] of Object.entries(MANIFEST)) for (const n of names) jobs.push([pack, n]);
  let done = 0;
  await Promise.all(jobs.map(async ([pack, name]) => {
    try {
      const gltf = await loader.loadAsync(`/models/${pack}/${name}.glb`);
      library.set(`${pack}/${name}`, bake(pack, name, gltf.scene));
    } catch (err) {
      console.warn(`model ${pack}/${name} failed to load`, err);
    }
    onProgress?.(++done, jobs.length);
  }));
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
 * with its base at y. Pass h = 0 to scale height with the footprint.
 */
export function fit(neutral: THREE.BufferGeometry[], team: THREE.BufferGeometry[], key: string,
  x: number, z: number, w: number, h: number, d: number, ry = 0, y = 0, parent?: THREE.Matrix4): boolean {
  const b = library.get(key);
  if (!b) return false;
  const size = b.box.getSize(new THREE.Vector3());
  const sx = w / size.x, sz = d / size.z;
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

/** The baked neutral geometry of a model (shared; do not dispose). */
export const geometryOf = (key: string) => library.get(key)?.neutral ?? null;
