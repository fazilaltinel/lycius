import * as THREE from 'three';
import { CAP } from './kit';

/** Body and coloured cloth at the same instant. Their topology stays fixed through the clip. */
export interface PoseFrame { neutral: THREE.BufferGeometry; team: THREE.BufferGeometry }

const WIDTH = 1024;
const half = THREE.DataUtils.toHalfFloat;

// Group nearby vertices only when their moving pose also agrees. Keeping the original indices
// into the atlas lets both detail levels sample the same positions, including at a zoom change.
function reduced(indices: number[], positions: number[], next: number[], masks: number[]) {
  if (indices.length < 1800) return indices;
  const groups = new Map<string, number>();
  const remap = masks.map((mask, i) => {
    const a = i * 3;
    const cell = (v: number) => Math.round(v * 24);
    const key = [mask, cell(positions[a]), cell(positions[a + 1]), cell(positions[a + 2]),
      Math.round(next[a] * 9), Math.round(next[a + 1] * 9), Math.round(next[a + 2] * 9)].join(',');
    const prev = groups.get(key);
    if (prev !== undefined) return prev;
    groups.set(key, i);
    return i;
  });
  const result: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]], b = remap[indices[i+1]], c = remap[indices[i+2]];
    if (a !== b && a !== c && b !== c) result.push(a, b, c);
  }
  return result.length ? result : indices;
}

/** A compact, immutable set of animation samples shared by matches and the menu. */
export class PoseAtlas {
  readonly texture: THREE.DataTexture;
  readonly geometry = new THREE.BufferGeometry();
  readonly distant: THREE.BufferAttribute;
  readonly rows: number;
  readonly offsets: number[] = [];

  constructor(poses: PoseFrame[][]) {
    const frames = poses.flat();
    const first = frames[0];
    const ids: number[] = [], masks: number[] = [], colors: number[] = [], indices: number[] = [];
    for (const part of ['neutral', 'team'] as const) {
      const g = first[part];
      const map = new Map<number, number>();
      const c = g.attributes.color;
      const count = g.index?.count ?? g.attributes.position.count;
      for (let i = 0; i < count; i++) {
        const v = g.index ? g.index.getX(i) : i;
        let slot = map.get(v);
        if (slot === undefined) {
          slot = ids.length;
          ids.push(v);
          masks.push(+(part === 'team'));
          map.set(v, slot);
          if (c && part === 'neutral') colors.push(c.getX(v), c.getY(v), c.getZ(v));
          else {
            const shade = c ? THREE.MathUtils.clamp(0.55 + 0.8 * Math.max(c.getX(v), c.getY(v), c.getZ(v)), 0.62, 1.1) : 1;
            colors.push(shade, shade, shade);
          }
        }
        indices.push(slot);
      }
    }
    this.rows = Math.ceil(ids.length / WIDTH);
    let start = 0;
    for (const pose of poses) { this.offsets.push(start); start += pose.length; }
    const pixels = new Uint16Array(WIDTH * this.rows * frames.length * 4);
    const rest: number[] = [], walk: number[] = [];
    for (let j = 0; j < frames.length; j++) {
      const frame = frames[j];
      const a = frame.neutral.attributes.position, b = frame.team.attributes.position;
      for (let i = 0; i < ids.length; i++) {
        const p = masks[i] ? b : a;
        const v = ids[i], k = (j * WIDTH * this.rows + i) * 4;
        const x = p.getX(v), y = p.getY(v), z = p.getZ(v);
        pixels[k] = half(x);
        pixels[k + 1] = half(y);
        pixels[k + 2] = half(z);
        if (!j) rest.push(x, y, z);
        if (j === (this.offsets[1] ?? 0)) walk.push(x, y, z);
      }
    }
    this.texture = new THREE.DataTexture(pixels, WIDTH, this.rows * frames.length, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.needsUpdate = true;
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(rest, 3));
    this.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    this.geometry.setAttribute('cloth', new THREE.Float32BufferAttribute(masks, 1));
    this.geometry.setIndex(indices);
    const far = reduced(indices, rest, walk, masks);
    this.distant = ids.length < 65535 ? new THREE.Uint16BufferAttribute(far, 1) : new THREE.Uint32BufferAttribute(far, 1);
  }
}

// The shadow caster samples the same stride and blend as the colour pass.
function animate(material: THREE.Material, atlas: PoseAtlas, horse: boolean, depth: boolean) {
  material.customProgramCacheKey = () => 'unit-pose-' + Number(depth);
  material.onBeforeCompile = shader => {
    shader.uniforms.samplesTex = { value: atlas.texture };
    shader.uniforms.isHorse = { value: +horse };
    shader.vertexShader = `
      uniform highp sampler2D samplesTex;
      uniform float isHorse;
      attribute vec4 stride;
      attribute float cloth;
      vec3 framePosition(float row) {
        return texelFetch(samplesTex, ivec2(gl_VertexID % 1024, gl_VertexID / 1024 + int(row)), 0).xyz;
      }
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = mix(framePosition(stride.x), framePosition(stride.y), stride.z);
      transformed.y += (fract(stride.w) - .5) * smoothstep(.18, .87, transformed.y);
    `);
    if (!depth) shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `
      float seed = floor(stride.w) / 7.;
      vec3 coat = mix(vec3(.42, .36, .34), vec3(1.4, 1.06, .74), seed);
      vec3 natural = mix(vec3(.87 + .21 * seed), coat, isHorse);
      vec3 clothTint = mix(instanceColor.rgb, vec3(.17, .135, .094), .14) * mix(.78, 1.22, seed);
      vColor = vec4(color * mix(natural, clothTint, cloth), 1.);
    `).replace('#include <project_vertex>', `
      vColor.rgb *= mix(.62, 1.05, smoothstep(.0, .65, transformed.y));
      #include <project_vertex>
    `);
  };
}

/** One instanced draw per rig and detail level, independent of how many strides are visible. */
export class PoseBatch {
  private meshes: THREE.InstancedMesh[] = [];
  private strides: THREE.InstancedBufferAttribute[] = [];
  private updates = Array.from({ length: 6 }, () => ({ start: 0, count: 0 }));

  constructor(parent: THREE.Object3D, private atlas: PoseAtlas, horse = false) {
    const material = new THREE.MeshLambertMaterial({ flatShading: true, vertexColors: true });
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    animate(material, atlas, horse, false);
    animate(depth, atlas, horse, true);
    for (const far of [false, true]) {
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(atlas.geometry.attributes)) g.setAttribute(name, attr);
      g.setIndex(far ? atlas.distant : atlas.geometry.index);
      const stride = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
      g.setAttribute('stride', stride);
      this.strides.push(stride);
      const mesh = new THREE.InstancedMesh(g, material, CAP);
      mesh.setColorAt(0, new THREE.Color());
      mesh.frustumCulled = mesh.visible = false;
      mesh.count = 0;
      mesh.castShadow = !far;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      parent.add(mesh);
      this.meshes.push(mesh);
    }
  }

  begin() {
    for (const mesh of this.meshes) mesh.count = 0;
  }

  push(matrix: THREE.Matrix4, color: THREE.Color, pose: number, frame: number, next: number,
    blend: number, breath: number, far: boolean) {
    const mesh = this.meshes[+far];
    if (mesh.count >= CAP) return;
    const i = mesh.count++;
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, color);
    const start = this.atlas.offsets[pose], rows = this.atlas.rows;
    this.strides[+far].setXYZW(i, (start + frame) * rows, (start + next) * rows, blend, breath);
  }

  end() {
    for (let i = 0; i < 2; i++) {
      const m = this.meshes[i];
      m.visible = m.count > 0;
      if (!m.visible) continue;
      this.upload(m.instanceMatrix, 3 * i, m.count);
      this.upload(m.instanceColor!, 3 * i + 1, m.count);
      this.upload(this.strides[i], 3 * i + 2, m.count);
    }
  }

  private upload(buffer: THREE.InstancedBufferAttribute, index: number, count: number) {
    const range = this.updates[index];
    range.count = count * buffer.itemSize;
    if (!buffer.updateRanges.length) buffer.updateRanges.push(range);
    buffer.needsUpdate = true;
  }
}
