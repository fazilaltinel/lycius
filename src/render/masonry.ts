import * as THREE from 'three';
import { surfaceRelief } from './surfaces';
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
export function masonryMaterial(clock = { value: 0 }, snow = { value: 0 }) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const map = texture ??= finishes();
  mat.customProgramCacheKey = () => 'masonry';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.snowCover = snow;
    shader.uniforms.finishes = { value: map };
    shader.uniforms.settlementTime = clock;
    shader.vertexShader = 'attribute vec4 finish; attribute vec3 motion; uniform float settlementTime; varying vec3 vFinish; varying float vRoof;\n' + shader.vertexShader.replace(
      '#include <color_vertex>',
      `vFinish = finish.xyz;
       vRoof = smoothstep(.34, .84, normal.y) * smoothstep(.13, .46, position.y) * (1. - finish.w);
       float lot = fract(dot(instanceMatrix[3].xz, vec2(0.371, 0.739)));
       vec3 patina = mix(vec3(.84,.79,.73), vec3(1.07,1.03,.98), lot);
       vColor = vec4(color * mix(patina, instanceColor, finish.w), 1.);`
    ).replace('#include <begin_vertex>', `
       #include <begin_vertex>
       float time = settlementTime + lot * 9.;
       if (motion.x == 1.) {
         float ripple = sin(5. * time - motion.y * 10.);
         transformed.z += motion.y * .19 * ripple;
         transformed.y += motion.y * .052 * sin(3. * time - motion.y * 6.);
       } else if (motion.x == 2.) {
         float a = time * .91;
         transformed.xy = motion.yz + mat2(cos(a),sin(a),-sin(a),cos(a)) * (position.xy - motion.yz);
       } else if (motion.x == 3.) {
         transformed.z += .57 * sin(time * .83 + motion.y);
         transformed.y += .012 * abs(sin(time * 6.));
       } else if (motion.x == 4.) {
         float gust = sin(2.1 * time - position.x * 3.4 - position.z * 1.8);
         transformed.x += (.13 + .19 * gust) * max(0., position.y - motion.y);
       }`);
    shader.fragmentShader = 'uniform float snowCover; uniform sampler2D finishes; varying vec3 vFinish; varying float vRoof;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
       vec4 weights = max(vec4(0.), 1. - abs(vFinish.z - vec4(1., 2., 3., 4.)));
       vec4 detail = texture2D(finishes, vFinish.xy);
       diffuseColor.rgb *= 1. + dot(weights, detail * 1.25 - 1.);
       float relief = dot(weights.xyz * detail.rgb, vec3(.007, .012, .004));
       float mottling = texture2D(finishes, vFinish.xy * .24 + .27).r;
       diffuseColor.rgb *= 1. + (mottling - .78) * dot(weights.xyz, vec3(.42, .57, .29));
       float snow = snowCover * vRoof * (.26 + .41 * smoothstep(.43,.98,mottling)) * (1. - weights.w);
       diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.69,.77,.85), snow);
       relief *= 1. - snow;`
    ).replace('#include <normal_fragment_maps>', surfaceRelief)
      .replace('#include <envmap_fragment>', `
       #include <envmap_fragment>
       vec3 eye = normalize(vViewPosition);
       vec3 reflected = transformDirectionByInverseViewMatrix(reflect(-eye, normal), viewMatrix);
       float glancing = 1. - clamp(dot(eye, normal), 0., 1.);
       vec3 sky = mix(vec3(.14,.19,.21), vec3(.68,.83,.91), smoothstep(-.72,.62,reflected.y));
       float pane = (.15 + .49 * glancing * glancing) * (.6 + detail.a * .58);
       outgoingLight = mix(outgoingLight, sky, weights.w * pane);
       outgoingLight += weights.y * reflectedLight.directDiffuse * (.32 * glancing * detail.g);`);
  };
  return mat;
}

/** Bake outward-facing panels with their own hard edges, UVs and foot shading. Coordinates start at the floor. */
export class Masonry {
  // Baked motion tags let flags, mill sails and market figures share the building draw.
  motion: [number, number, number] = [0, 0, 0];
  private movement: number[] = [];
  private positions: number[] = [];
  private colors: number[] = [];
  private finishes: number[] = [];
  private indices: number[] = [];
  private color = new THREE.Color();
  // A small, temporary height field captures occlusion between neighbouring wings and under eaves.
  private skyline = new Float32Array(80 * 80);

  private shadeFootprint(x: number, z: number, w: number, d: number, top: number) {
    if (w < 0.09 || d < 0.09 || top < 0.12 || this.motion[0]) return;
    const x0 = Math.max(0, Math.round((x - w / 2) * 16) + 40);
    const x1 = Math.min(80, Math.round((x + w / 2) * 16) + 40);
    const z0 = Math.max(0, Math.round((z - d / 2) * 16) + 40);
    const z1 = Math.min(80, Math.round((z + d / 2) * 16) + 40);
    for (let j = z0; j < z1; j++) for (let i = x0; i < x1; i++) {
      const k = j * 80 + i;
      this.skyline[k] = Math.max(this.skyline[k], top);
    }
  }

  private occlusion(x: number, z: number, y: number) {
    const i = Math.floor(x * 16) + 40, j = Math.floor(z * 16) + 40;
    if (i < 0 || j < 0 || i >= 80 || j >= 80) return 0;
    return THREE.MathUtils.clamp((this.skyline[j * 80 + i] - y - 0.02) * 2.5, 0, 1);
  }

  face(points: Point[], paint: string, surface = 0, shade = 1) {
    const start = this.positions.length / 3;
    const team = paint === TEAM;
    const c = this.color.set(team ? 0xffffff : paint);
    const [a, b, d] = points;
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const width = Math.hypot(dx, dz) || 1;
    const height = Math.hypot(d[1] - a[1], ((d[2] - a[2]) * dx - (d[0] - a[0]) * dz) / width);
    for (let i = 0; i < points.length; i++) {
      const [x, y, z] = points[i];
      const k = (i < 2 ? shade : 1) * (y < 0.09 && surface && shade < 1 ? 0.69 : 1);
      const [tag, u, v] = this.motion;
      this.movement.push(tag, tag === 1 ? x - u : u, v);
      this.positions.push(x, y, z);
      this.colors.push(c.r * k, c.g * k, c.b * k);
      this.finishes.push(((x - a[0]) * dx + (z - a[2]) * dz) / width, i < 2 ? 0 : height, surface, +team);
    }
    this.indices.push(start, start + 1, start + 2);
    if (points.length === 4) this.indices.push(start, start + 2, start + 3);
  }

  box(x: number, z: number, y: number, w: number, d: number, h: number, paint: string, surface = 0, shade = 0.74) {
    this.shadeFootprint(x, z, w, d, y + h);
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
    this.shadeFootprint(x, z, w, d, y + h * 0.18);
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

  geometry(mirror = false, distant = false, damaged = false) {
    // Keep the same foundation and silhouette at distance. Remove fine trim, never big wall panels.
    const positions = this.positions;
    if (distant) {
      const kept: number[] = [];
      for (let i = 0; i < this.indices.length; i += 3) {
        const a = this.indices[i] * 3, b = this.indices[i + 1] * 3, c = this.indices[i + 2] * 3;
        const ux = positions[b] - positions[a], uy = positions[b+1] - positions[a+1], uz = positions[b+2] - positions[a+2];
        const vx = positions[c] - positions[a], vy = positions[c+1] - positions[a+1], vz = positions[c+2] - positions[a+2];
        const area = (uy*vz-uz*vy)**2 + (uz*vx-ux*vz)**2 + (ux*vy-uy*vx)**2;
        if (area > 0.00024 || this.finishes[this.indices[i] * 4 + 3]) kept.push(this.indices[i], this.indices[i+1], this.indices[i+2]);
      }
      this.indices = kept;
    }
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i+1], z = positions[i+2];
      if (damaged && y > 0.08) {
        // Sink and scorch one corner. Equal coordinates deform together, keeping the roof closed.
        const scar = Math.min(1, Math.max(0, 0.2 + x * 0.93 - z * 0.17 + Math.sin(z * 11 + x * 7) * 0.078));
        positions[i+1] -= (y - 0.08) * scar * 0.32;
        for (let j = 0; j < 3; j++) this.colors[i+j] *= 1 - scar * 0.88;
        this.movement[i] = 0;
      }
      if (mirror) {
        positions[i] = -x;
        if (this.movement[i] === 2) this.movement[i+1] *= -1;
      }
    }
    if (mirror) this.indices.reverse();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('motion', new THREE.Float32BufferAttribute(this.movement, 3));
    g.setAttribute('finish', new THREE.Float32BufferAttribute(this.finishes, 4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    const normal = g.attributes.normal, color = g.attributes.color;
    for (let i = 0; i < color.count; i++) {
      if (this.movement[3 * i] || this.finishes[4 * i + 3]) continue;
      const sign = mirror ? -1 : 1;
      const x = (positions[i * 3] + normal.getX(i) * 0.082) * sign;
      const z = positions[i * 3 + 2] + normal.getZ(i) * 0.082;
      const y = positions[i * 3 + 1];
      const shade = this.occlusion(x, z, y) * 0.17 +
        (this.occlusion(x - 0.14, z, y) + this.occlusion(x + 0.14, z, y) +
         this.occlusion(x, z - 0.14, y) + this.occlusion(x, z + 0.14, y)) * 0.043;
      color.setXYZ(i, color.getX(i) * (1 - shade), color.getY(i) * (1 - shade * 0.93), color.getZ(i) * (1 - shade * 0.78));
    }
    return g;
  }
}
