import * as THREE from 'three';
import type { FogLayer } from './fog';
import { CAP } from './kit';
import { detailTile } from './surfaces';

/** Local coordinates. The bow or nose points along negative Z. */
export type Point = [number, number, number];
/** The last three components describe the pivot or amplitude for each moving part. */
export type Motion = [number, number, number, number];
/** Material tags in a single mesh. Negative values reserve a panel for player livery. */
export const TEAM = 'team', PLANK = 1, METAL = 2, GLASS = 3, CLOTH = 4, ALLOY = 5, CANVAS = 6;
const fixed: Motion = [0, 0, 0, 0];

/** Builds hard-edged panels in one vertex buffer. No scene nodes for individual fittings. */
export class Craft {
  private positions: number[] = [];
  private colors: number[] = [];
  private movement: number[] = [];
  private indices: number[] = [];
  private color = new THREE.Color();
  motion: Motion = fixed;

  panel(paint: string, points: Point[], finish = 0) {
    const start = this.positions.length / 3;
    const team = paint === TEAM;
    const c = this.color.set(team ? 0xffffff : paint);
    for (const p of points) {
      this.positions.push(...p);
      this.colors.push(c.r, c.g, c.b, team ? -1 : finish);
      this.movement.push(...this.motion);
    }
    for (let i = 1; i < points.length - 1; i++) this.indices.push(start, start + i, start + i + 1);
  }

  join(paint: string, a: Point[], b: Point[], finish = 0) {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      this.panel(paint, [a[i], a[j], b[j], b[i]], finish);
    }
  }

  box(paint: string, x: number, y: number, z: number, w: number, h: number, d: number, finish = 0, taper = 1) {
    const ring = (level: number, k: number): Point[] => [
      [x-w*k,level,z-d*k], [x+w*k,level,z-d*k], [x+w*k,level,z+d*k], [x-w*k,level,z+d*k],
    ];
    const low = ring(y - h / 2, 0.5), high = ring(y + h / 2, taper / 2);
    this.join(paint, low, high, finish);
    this.panel(paint, low, finish);
    this.panel(paint, high.reverse(), finish);
  }

  rod(paint: string, a: Point, b: Point, radius: number, sides = 5, tip = radius, finish = 0) {
    const axis = new THREE.Vector3(b[0]-a[0], b[1]-a[1], b[2]-a[2]).normalize();
    const right = new THREE.Vector3(1, 0, 0);
    if (Math.abs(axis.x) > 0.9) right.set(0, 1, 0);
    right.cross(axis).normalize();
    const up = new THREE.Vector3().crossVectors(axis, right);
    const base: Point[] = [], end: Point[] = [];
    for (let i = 0; i < sides; i++) {
      const angle = 2 * Math.PI * i / sides;
      const v = right.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
      base.push([a[0]+radius*v.x, a[1]+radius*v.y, a[2]+radius*v.z]);
      end.push([b[0]+tip*v.x, b[1]+tip*v.y, b[2]+tip*v.z]);
    }
    this.join(paint, base, end, finish);
    this.panel(paint, base.reverse(), finish);
    this.panel(paint, end, finish);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('paint', new THREE.Float32BufferAttribute(this.colors, 4));
    g.setAttribute('motion', new THREE.Float32BufferAttribute(this.movement, 4));
    g.setIndex(this.indices);
    g.computeVertexNormals();
    return g;
  }
}

// The colour and depth passes use identical motion so the shadows follow the sails and rotors.
function movement(mat: THREE.Material, depth: boolean) {
  mat.customProgramCacheKey = () => depth ? 'craft-depth' : 'craft';
  mat.onBeforeCompile = shader => {
    shader.vertexShader = `
      attribute vec4 motion;
      attribute vec3 phase;
      mat2 spin(float a) { return mat2(cos(a), sin(a), -sin(a), cos(a)); }
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float t = phase.x;
      if (motion.x == 1.) {
        float slack = sin(3.14159 * clamp((motion.y - position.y) / motion.z, 0., 1.));
        transformed.z -= motion.z * .054 * slack * sin(t * 2.9 + position.x * 5. + position.y * 2.);
      } else if (motion.x == 2.) {
        float lengthFromMast = position.z - motion.y;
        transformed.x += lengthFromMast * .21 * sin(5. * t - 18. * lengthFromMast);
      } else if (motion.x == 3.) {
        transformed.xy = motion.yz + spin(phase.y) * (position.xy - motion.yz);
      } else if (motion.x == 4.) {
        transformed.xz = motion.yz + spin(phase.y) * (position.xz - motion.yz);
      } else if (motion.x == 5.) {
        transformed.yz = motion.yz + spin(phase.y * 2.) * (position.yz - motion.yz);
      } else if (motion.x == 7.) {
        // Retract to a point inside the belly, including in the shadow pass.
        transformed = mix(motion.yzw, position, phase.z);
      } else if (motion.x == 6.) {
        float reach = abs(position.x) - motion.y;
        transformed.z += reach * .59 * sin(t * 4.6) * phase.y;
        transformed.y += reach * .23 * cos(t * 4.6) * phase.y;
      }
    `);
    if (depth) return;
    shader.uniforms.craftGrain = { value: detailTile() };
    shader.vertexShader = 'attribute vec4 paint; varying vec4 vPanel;\n' +
      shader.vertexShader.replace('#include <color_vertex>', `
        vColor = vec4(paint.w < 0. ? instanceColor.rgb : paint.rgb, 1.);
        vPanel = vec4(position, paint.w);
      `);
    shader.fragmentShader = 'uniform sampler2D craftGrain; varying vec4 vPanel;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 wood = texture2D(craftGrain, vec2(vPanel.x + vPanel.y, vPanel.z * .22)).rgb;
        float seams = abs(fract((vPanel.x + vPanel.y) * 14.) - .5);
        float planks = smoothstep(.40, .5, seams) * (1. - smoothstep(.12, .47, fwidth(vPanel.x + vPanel.y) * 14.));
        float grain = wood.b - .5;
        if (vPanel.w == 1.) diffuseColor.rgb *= .99 - .22 * planks + .22 * grain;
        if (vPanel.w == 2.) diffuseColor.rgb *= .96 + .13 * grain;
        if (vPanel.w == 4.) diffuseColor.rgb *= .94 + .14 * grain;
        if (vPanel.w >= 5.) {
          // Fade narrow seams before they shimmer at normal map zoom.
          vec2 uv = vPanel.xz + vPanel.y * vec2(.26, .75);
          vec2 cells = uv * (vPanel.w == 6. ? vec2(13., 3.) : vec2(4.8, 6.3));
          vec2 px = max(fwidth(cells), vec2(.001));
          vec2 line = 1. - smoothstep(vec2(0.), px + .025, abs(fract(cells) - .5));
          line *= 1. - smoothstep(vec2(.11), vec2(.55), px);
          float wear = texture2D(craftGrain, uv * 1.65).r - .5;
          diffuseColor.rgb *= 1. + .21 * wear + .11 * grain - .23 * max(line.x, line.y);
        }
        diffuseColor.rgb *= mix(.62, 1.03, smoothstep(-.08, .26, vPanel.y));
      `).replace('#include <envmap_fragment>', `
        #include <envmap_fragment>
        vec3 eye = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
        float rim = 1. - abs(dot(eye, normal));
        if (vPanel.w == 3.) {
          vec3 ray = transformDirectionByInverseViewMatrix(reflect(-eye, normal), viewMatrix);
          outgoingLight += vec3(.19, .34, .47) * (.09 + .48 * rim + .41 * max(0., ray.y));
        } else if (vPanel.w == 2. || vPanel.w == 5.) outgoingLight += vec3(.072, .085, .098) * rim * rim;
      `);
  };
}

const cache = new Map<number, THREE.BufferGeometry>();

class CraftBatch extends THREE.InstancedMesh {
  private ranges = Array.from({ length: 3 }, () => ({ start: 0, count: 0 }));

  finish() {
    this.visible = this.count > 0;
    if (!this.visible) return;
    this.upload(this.instanceMatrix, 0);
    this.upload(this.instanceColor!, 1);
    this.upload(this.geometry.getAttribute('phase') as THREE.InstancedBufferAttribute, 2);
  }

  private upload(buffer: THREE.InstancedBufferAttribute, index: number) {
    const range = this.ranges[index];
    range.count = this.count * buffer.itemSize;
    if (!buffer.updateRanges.length) buffer.updateRanges.push(range);
    buffer.needsUpdate = true;
  }
}

/** One lazy instanced batch per craft type, with independent animation phases for every instance. */
export class CraftBank {
  private batches = new Map<number, CraftBatch>();
  private material = new THREE.MeshLambertMaterial({ flatShading: true, side: THREE.DoubleSide });
  private depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });

  constructor(private parent: THREE.Object3D, fog: FogLayer, private build: (kind: number) => THREE.BufferGeometry) {
    movement(this.material, false);
    movement(this.depth, true);
    fog.apply(this.material);
  }

  begin() {
    for (const mesh of this.batches.values()) mesh.count = 0;
  }

  push(kind: number, matrix: THREE.Matrix4, color: THREE.Color, time: number, motion: number, gear = 0) {
    let mesh = this.batches.get(kind);
    if (!mesh) {
      let base = cache.get(kind);
      if (!base) {
        base = this.build(kind);
        cache.set(kind, base);
      }
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(base.attributes)) g.setAttribute(name, attr);
      g.setIndex(base.index);
      g.setAttribute('phase', new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3));
      mesh = new CraftBatch(g, this.material, CAP);
      mesh.count = 0;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.customDepthMaterial = this.depth;
      this.batches.set(kind, mesh);
      this.parent.add(mesh);
    }
    if (mesh.count >= CAP) return;
    const i = mesh.count++;
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, color);
    mesh.geometry.attributes.phase.setXYZ(i, time, motion, gear);
  }

  end() {
    for (const mesh of this.batches.values()) mesh.finish();
  }
}
