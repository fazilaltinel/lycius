import * as THREE from 'three';
import { CAP, instanceUpdates } from './kit';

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
    const surfaces: number[] = [], coarse: number[] = [];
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
          surfaces.push(g.attributes.surface?.getX(v) ?? 0);
          masks.push(+(part === 'team'));
          map.set(v, slot);
          if (c && part === 'neutral') colors.push(c.getX(v), c.getY(v), c.getZ(v));
          else {
            const shade = c ? THREE.MathUtils.clamp(0.55 + 0.8 * Math.max(c.getX(v), c.getY(v), c.getZ(v)), 0.62, 1.1) : 1;
            colors.push(shade, shade, shade);
          }
        }
        indices.push(slot);
        if (!(surfaces[slot] & 2)) coarse.push(slot);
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
    this.geometry.setAttribute('polish', new THREE.Uint8BufferAttribute(surfaces.map(s => s & 1), 1));
    this.geometry.setIndex(indices);
    const far = reduced(coarse, rest, walk, masks);
    this.distant = ids.length < 65535 ? new THREE.Uint16BufferAttribute(far, 1) : new THREE.Uint32BufferAttribute(far, 1);
  }
}

// The shadow caster samples the same stride and blend as the colour pass.
function animate(material: THREE.Material, atlas: PoseAtlas, horse: boolean, depth: boolean) {
  material.customProgramCacheKey = () => 'unit-pose-' + Number(depth);
  material.onBeforeCompile = shader => {
    if (material instanceof THREE.MeshPhongMaterial) {
      shader.vertexShader = 'attribute float polish; varying float vPolish;\n' +
        shader.vertexShader.replace('#include <fog_vertex>',
          'vPolish = polish;\n#include <fog_vertex>');
      shader.fragmentShader = 'varying float vPolish;\n' + shader.fragmentShader.replace('#include <specularmap_fragment>',
        '#include <specularmap_fragment>\nspecularStrength *= mix(.038, 1., vPolish);');
    }
    shader.uniforms.samplesTex = { value: atlas.texture };
    shader.uniforms.isHorse = { value: +horse };
    shader.vertexShader = `
      uniform highp sampler2D samplesTex;
      uniform float isHorse;
      attribute vec4 stride;
      attribute vec4 previousStride;
      attribute float cloth;
      vec3 framePosition(float row) {
        return texelFetch(samplesTex, ivec2(gl_VertexID % 1024, gl_VertexID / 1024 + int(row)), 0).xyz;
      }
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = mix(framePosition(stride.x), framePosition(stride.y), stride.z);
      if (previousStride.w > .001) {
        vec3 previous = mix(framePosition(previousStride.x), framePosition(previousStride.y), previousStride.z);
        transformed = mix(transformed, previous, previousStride.w);
      }
      transformed.y += (fract(stride.w) - .5) * smoothstep(.18, .87, transformed.y);
    `);
    if (!depth) shader.vertexShader = shader.vertexShader.replace('#include <color_vertex>', `
      float region = floor(stride.w / 8.);
      float seed = mod(floor(stride.w), 8.) / 7.;
      vec3 coat = mix(vec3(.42, .36, .34), vec3(1.4, 1.06, .74), seed);
      vec3 natural = mix(vec3(.87 + .21 * seed), coat, isHorse);
      vec3 clothTint = mix(instanceColor.rgb, vec3(.17, .135, .094), .14) * mix(.78, 1.22, seed);
      // Weave contrast bands through tunics and shield fronts in rest space.
      if (region > .5 && isHorse < .5 && cloth > .5) {
        float band = position.y + (mod(region, 3.) - 1.) * position.x;
        float braid = 1. - smoothstep(.015, .062, abs(band - .52));
        vec3 thread = mod(region, 2.) > .5 ? vec3(.73,.49,.22) : vec3(.82,.74,.54);
        clothTint = mix(clothTint, thread, braid * .68);
      }
      vec3 dyed = color * mix(natural, clothTint, cloth);
      if (isHorse > .5) {
        // Keep the mane dark on greys. Markings stay fixed to the rest pose.
        float hair = smoothstep(.035, .16, color.r);
        if (seed > .92) dyed = mix(dyed, vec3(.53, .51, .46), hair);
        if (seed < .2) dyed = mix(dyed, vec3(.63, .57, .48), hair * (1. - smoothstep(.1, .165, position.y)));
      }
      vColor = vec4(dyed, 1.);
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
  private previous: THREE.InstancedBufferAttribute[] = [];
  private uploads: ((count: number) => void)[] = [];

  constructor(parent: THREE.Object3D, private atlas: PoseAtlas, horse = false) {
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    animate(depth, atlas, horse, true);
    for (const far of [false, true]) {
      const material = far ? new THREE.MeshLambertMaterial({ flatShading: true, vertexColors: true }) :
        new THREE.MeshPhongMaterial({ flatShading: true, vertexColors: true, specular: 0x948670, shininess: 18 });
      animate(material, atlas, horse, false);
      const g = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(atlas.geometry.attributes)) g.setAttribute(name, attr);
      g.setIndex(far ? atlas.distant : atlas.geometry.index);
      const stride = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
      g.setAttribute('stride', stride);
      this.strides.push(stride);
      const previous = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
      g.setAttribute('previousStride', previous);
      this.previous.push(previous);
      const mesh = new THREE.InstancedMesh(g, material, CAP);
      mesh.setColorAt(0, new THREE.Color());
      mesh.frustumCulled = mesh.visible = false;
      mesh.count = 0;
      mesh.castShadow = !far;
      mesh.receiveShadow = true;
      mesh.customDepthMaterial = depth;
      parent.add(mesh);
      this.meshes.push(mesh);
      this.uploads.push(instanceUpdates(mesh, mesh.instanceColor!, stride, previous));
    }
  }

  begin() {
    for (const mesh of this.meshes) mesh.count = 0;
  }

  push(matrix: THREE.Matrix4, color: THREE.Color, pose: number, frame: number, next: number,
    blend: number, breath: number, far: boolean, source?: THREE.Vector4) {
    const mesh = this.meshes[+far];
    if (mesh.count >= CAP) return;
    const i = mesh.count++;
    mesh.setMatrixAt(i, matrix);
    mesh.setColorAt(i, color);
    const start = this.atlas.offsets[pose], rows = this.atlas.rows;
    const previous = this.previous[+far];
    if (source) {
      const row = this.atlas.offsets[source.x], f = Math.floor(source.y);
      previous.setXYZW(i, (row + f) * rows, (row + source.z) * rows, source.y - f, source.w);
    } else previous.setW(i, 0);
    this.strides[+far].setXYZW(i, (start + frame) * rows, (start + next) * rows, blend, breath);
  }

  end() {
    for (let i = 0; i < 2; i++) {
      const m = this.meshes[i];
      this.uploads[i](m.count);
    }
  }
}
