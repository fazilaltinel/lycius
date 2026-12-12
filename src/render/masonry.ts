import * as THREE from 'three';
import { hash2 } from '../sim/rng';

type Point = [number, number, number];
/** Sentinel for fabric that takes its owner's colour. */
export const TEAM = 'team';
/** Channels of the shared surface texture, with zero reserved for plain paint. */
export const STONE = 1, TILE = 2, BOARD = 3, GLASS = 4;

// Pack four independent height/value patterns into one repeating, mipmapped texture.
// A metre of roofing can repeat without sampling bricks at the edge of an atlas.
function finishes() {
  const data = new Uint8ClampedArray(128 * 128 * 4);
  const noise = (x: number, y: number) => hash2(x, y, 312);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const i = (128 * y + x) * 4;
    const grit = noise(x, y) * 43 + noise(x >> 2, y >> 2) * 22 - 18;
    const u = (x + 16 * Math.floor(y / 16)) % 128;
    const block = noise(u >> 5, y >> 4);
    data[i] = (u % 32 < 2 || y % 16 < 2 ? 115 : 176 + block * 48) + grit;
    const roll = Math.sin(x * Math.PI / 4);
    data[i + 1] = (y % 16 < 3 ? 82 : 172 + 44 * roll + noise(x >> 3, y >> 4) * 61) + grit;
    data[i + 2] = (y % 16 < 2 ? 82 : 154 + noise(0, y >> 4) * 49 + noise(x >> 5, y) * 29) + grit;
    data[i + 3] = x % 16 < 2 || y % 32 < 4 ? 245 : 70 + (y % 32) * 2 + noise(x >> 4, y >> 5) * 77;
  }
  const tex = new THREE.DataTexture(new Uint8Array(data.buffer), 128, 128);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = tex.needsUpdate = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

let texture: THREE.DataTexture | undefined;

/** One lighting pass for the whole building, including owner-dyed cloth and trim. */
export function masonryMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const map = texture ??= finishes();
  mat.customProgramCacheKey = () => 'masonry';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.finishes = { value: map };
    shader.vertexShader = 'attribute vec4 finish; varying vec3 vFinish;\n' + shader.vertexShader.replace(
      '#include <color_vertex>',
      `vFinish = finish.xyz;
       vColor = vec4(color * mix(vec3(1.), instanceColor, finish.w), 1.);`
    );
    shader.fragmentShader = 'uniform sampler2D finishes; varying vec3 vFinish;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       vec4 weights = max(vec4(0.), 1. - abs(vFinish.z - vec4(1., 2., 3., 4.)));
       vec4 detail = texture2D(finishes, vFinish.xy);
       diffuseColor.rgb *= 1. + dot(weights, detail * 1.25 - 1.);`
    );
  };
  return mat;
}

/** Bake outward-facing panels with their own hard edges, UVs and foot shading. Coordinates start at the floor. */
export class Masonry {
  private positions: number[] = [];
  private colors: number[] = [];
  private finishes: number[] = [];
  private indices: number[] = [];
  private color = new THREE.Color();

  face(points: Point[], paint: string, surface = 0, shade = 1) {
    const start = this.positions.length / 3;
    const team = paint === TEAM;
    const c = this.color.set(team ? 0xffffff : paint);
    const [a, b, d] = points;
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const width = Math.hypot(dx, dz);
    const height = Math.hypot(d[1] - a[1], ((d[2] - a[2]) * dx - (d[0] - a[0]) * dz) / width);
    for (let i = 0; i < points.length; i++) {
      const [x, y, z] = points[i];
      const k = i < 2 ? shade : 1;
      this.positions.push(x, y, z);
      this.colors.push(c.r * k, c.g * k, c.b * k);
      this.finishes.push(((x - a[0]) * dx + (z - a[2]) * dz) / width, i < 2 ? 0 : height, surface, +team);
    }
    this.indices.push(start, start + 1, start + 2);
    if (points.length === 4) this.indices.push(start, start + 2, start + 3);
  }

  box(x: number, z: number, y: number, w: number, d: number, h: number, paint: string, surface = 0, shade = 0.74) {
    const l = x - w / 2, r = x + w / 2, f = z + d / 2, b = z - d / 2, t = y + h;
    this.face([[l,y,f],[r,y,f],[r,t,f],[l,t,f]], paint, surface, shade);
    this.face([[r,y,b],[l,y,b],[l,t,b],[r,t,b]], paint, surface, shade);
    this.face([[r,y,f],[r,y,b],[r,t,b],[r,t,f]], paint, surface, shade);
    this.face([[l,y,b],[l,y,f],[l,t,f],[l,t,b]], paint, surface, shade);
    this.face([[l,t,f],[r,t,f],[r,t,b],[l,t,b]], paint, surface);
    // Closed undersides also cast shadows with Three's back-face shadow pass.
    this.face([[l,y,b],[r,y,b],[r,y,f],[l,y,f]], paint);
  }

  // Taper the four sides independently for hips, mansards, gables and clipped eaves.
  slope(x: number, z: number, y: number, w: number, d: number, h: number, topW: number, topD: number,
    paint: string, surface = TILE, end = paint, endSurface = paint === end ? surface : STONE) {
    for (const s of [-1, 1]) {
      const a = s * w / 2, b = s * d / 2, c = s * topW / 2, e = s * topD / 2;
      const front: Point[] = [[x-a,y,z+b],[x+a,y,z+b],[x+c,y+h,z+e]];
      if (c) front.push([x-c,y+h,z+e]);
      this.face(front, paint, surface, 0.68);
      const side: Point[] = [[x+a,y,z+b],[x+a,y,z-b],[x+c,y+h,z-e]];
      if (e) side.push([x+c,y+h,z+e]);
      this.face(side, end, endSurface, 0.74);
    }
    if (topW && topD) this.face([[x-topW/2,y+h,z+topD/2],[x+topW/2,y+h,z+topD/2],
      [x+topW/2,y+h,z-topD/2],[x-topW/2,y+h,z-topD/2]], paint, surface);
  }

  round(x: number, z: number, y: number, radius: number, h: number, paint: string, top = radius, sides = 8, surface = 0) {
    const point = (i: number, r: number, level: number): Point => {
      const angle = 2 * Math.PI * (i - 0.5) / sides;
      return [x + r * Math.sin(angle), level, z + r * Math.cos(angle)];
    };
    for (let i = 0; i < sides; i++) {
      const a = point(i, top, y + h), b = point(i + 1, top, y + h);
      const side = [point(i, radius, y), point(i + 1, radius, y), b];
      if (top) {
        side.push(a);
        this.face([a, b, [x, y + h, z]], paint);
      }
      this.face(side, paint, surface, 0.66);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('finish', new THREE.Float32BufferAttribute(this.finishes, 4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    return g;
  }
}
