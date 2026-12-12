import { Climate, Terrain } from '../data/terrain';
import * as THREE from 'three';
import { hash2 } from '../sim/rng';
import { ClimateLook } from './climate';

let tile: THREE.DataTexture | undefined;

/**
 * A shared, seamless field of fine detail. Bake once, including mipmaps for
 * the strategic view. Channels hold rolling noise, broken ridges, grit and broad cloud shadows.
 */
export function detailTile(): THREE.DataTexture {
  if (tile) return tile;
  const size = 256;
  const pixels = new Uint8ClampedArray(size * size * 4);
  const smooth = (x: number) => x * x * (3 - 2 * x);
  function noise(x: number, y: number, cells: number) {
    const u = x * cells / size, v = y * cells / size;
    const i = u | 0, j = v | 0, a = (i + 1) % cells, b = (j + 1) % cells;
    const tx = smooth(u - i), ty = smooth(v - j);
    const top = hash2(i, j, cells) * (1 - tx) + hash2(a, j, cells) * tx;
    const bottom = hash2(i, b, cells) * (1 - tx) + hash2(a, b, cells) * tx;
    return top * (1 - ty) + bottom * ty - 0.5;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const a = noise(x, y, 8), b = noise(x, y, 16), c = noise(x, y, 32);
    const d = noise(x, y, 64), e = noise(x, y, 128);
    const grain = hash2(x, y, 917) - 0.5;
    pixels[i] = 128 + 160 * a + 98 * b + 69 * c + 48 * d + 36 * e;
    pixels[i + 1] = 245 - 445 * Math.abs(b + 0.54 * c + 0.32 * d + 0.18 * e);
    pixels[i + 2] = 128 + 75 * c + 95 * d + 110 * e + 126 * grain;
    pixels[i + 3] = 128 + 166 * noise(x, y, 4) + 91 * a + 53 * b + 22 * c;
  }
  tile = new THREE.DataTexture(new Uint8Array(pixels.buffer), size, size);
  tile.wrapS = tile.wrapT = THREE.RepeatWrapping;
  tile.magFilter = THREE.LinearFilter;
  tile.minFilter = THREE.LinearMipmapLinearFilter;
  tile.generateMipmaps = true;
  tile.needsUpdate = true;
  return tile;
}

/** Screen derivatives recover a small height gradient from the values already sampled for colour.
 * Using the view-space pixel footprint lets the relief disappear naturally with distance. */
export const surfaceRelief = `
  #include <normal_fragment_maps>
  vec3 dxSurface = dFdx(-vViewPosition), dySurface = dFdy(-vViewPosition);
  vec3 across = cross(dySurface, normal), along = cross(normal, dxSurface);
  float area = dot(dxSurface, across);
  vec3 grad = across * dFdx(relief) + along * dFdy(relief);
  normal = normalize(normal - sign(area) * grad / max(abs(area), .000012));
`;

/** Layer soil, scree and shoreline over the climate colours on the ground mesh. */
export function groundMaterial(look: ClimateLook, climate: Climate, waterY: number) {
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.customProgramCacheKey = () => 'ground';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      detail: { value: detailTile() },
      textureStrength: { value: climate === 'snow' ? 0.36 : climate === 'arid' ? 0.55 : 0.84 },
      soil: { value: new THREE.Color(look.dry) },
      scree: { value: new THREE.Color(look.rock) },
      sand: { value: new THREE.Color(look.ground[Terrain.Beach]) },
      sea: { value: waterY },
    });
    shader.vertexShader = 'varying vec4 vLand;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vLand = vec4(position, normal.y);`);
    shader.fragmentShader = `
      varying vec4 vLand;
      uniform sampler2D detail;
      uniform vec3 soil, scree, sand;
      uniform float sea, textureStrength;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 p = vLand.xz;
      vec3 field = texture2D(detail, p / 31.0).rgb;
      vec3 turf = texture2D(detail, mat2(0.8, 0.6, -0.6, 0.8) * p / 6.3).rgb;
      vec3 fine = texture2D(detail, p / 2.15).rgb;
      float patchiness = field.r * 0.60 + turf.r * 0.26 + fine.b * 0.14;
      float bare = smoothstep(0.54, 0.77, patchiness);
      float jagged = smoothstep(0.012, 0.065, 1.0 - vLand.w);
      float height = vLand.y - sea;
      float coast = 1.0 - smoothstep(0.06, 0.26, height + (turf.r - 0.5) * 0.13);
      vec3 base = mix(diffuseColor.rgb, soil, bare * 0.75);
      base = mix(base, sand, coast * smoothstep(-0.22, 0.0, height));
      base = mix(base, scree, jagged * smoothstep(0.08, 0.35, height));
      float relief = textureStrength * ((.013 + jagged * .046) * turf.g + .009 * fine.b + .035 * turf.r);
      float grain = (field.b - 0.5) * 0.29 + (turf.b - 0.5) * 0.40 + (fine.b - 0.5) * 0.26;
      float fissures = (turf.g - 0.6) * (0.11 + 0.55 * jagged);
      float wet = 0.68 + 0.32 * smoothstep(0.0, 0.105, height + 0.05 * (fine.r - 0.5));
      diffuseColor.rgb = base * wet * max(0.35, 0.96 + grain * textureStrength + fissures + (patchiness - 0.5) * 0.52);
    `).replace('#include <normal_fragment_maps>', surfaceRelief);
  };
  return material;
}

/** A single surface with a depth map sampled from the actual rendered shoreline. */
export class Water {
  readonly mesh: THREE.Mesh;
  private time = { value: 0 };
  private depth: THREE.DataTexture;
  private version = -1;

  constructor(size: number, look: ClimateLook, private sea: number, private ground: THREE.BufferAttribute) {
    const side = size + 1;
    this.depth = new THREE.DataTexture(new Uint8Array(side * side), side, side, THREE.RedFormat);
    this.depth.magFilter = this.depth.minFilter = THREE.LinearFilter;
    const material = new THREE.MeshPhongMaterial({
      color: look.water, transparent: true, opacity: 0.91, shininess: 50, specular: '#8bb3bf',
    });
    material.customProgramCacheKey = () => 'sea';
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        detail: { value: detailTile() }, bathymetry: { value: this.depth },
        side: { value: side }, tide: this.time,
      });
      shader.vertexShader = 'varying vec2 vSea;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vSea = (modelMatrix * vec4(position, 1.0)).xz;`);
      shader.fragmentShader = `
        varying vec2 vSea;
        uniform sampler2D detail, bathymetry;
        uniform float side, tide;
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 uv = (vSea + 0.5) / side;
        float depth = texture2D(bathymetry, uv).r - 0.25;
        vec2 edge = min(uv, 1.0 - uv);
        depth = mix(depth, 0.68, smoothstep(0.0, 0.02, -min(edge.x, edge.y)));
        vec2 drift = vec2(0.024, 0.011) * tide;
        vec3 swell = texture2D(detail, vSea / 23.0 + drift * 0.15).rgb;
        vec3 wave = texture2D(detail, vSea * vec2(0.078, 0.25) + drift).rgb;
        vec3 ripple = texture2D(detail, vSea * vec2(0.15, 0.44) - drift.yx + 0.027 * swell.r).rgb;
        float crest = wave.r * 0.52 + ripple.r * 0.48;
        float deep = smoothstep(0.07, 0.63, depth + (swell.r - 0.5) * 0.24);
        vec3 lagoon = diffuseColor.rgb * vec3(1.28, 1.86, 1.24);
        vec3 blue = diffuseColor.rgb * vec3(0.30, 0.58, 0.77);
        vec3 seaColor = mix(lagoon, blue, deep);
        seaColor *= 0.72 + crest * 0.38 + swell.r * 0.19;
        float relief = (crest * .095 + swell.r * .077 + wave.g * .014) * (.45 + .55 * deep);
        float light = smoothstep(0.67, 0.89, crest) * ripple.g * (0.35 + wave.b);
        float wash = depth + 0.083 * (crest - 0.5) + 0.018 * sin(1.6 * tide + 6.0 * swell.r);
        float foam = (1.0 - smoothstep(0.01, 0.085, abs(wash - 0.033))) * smoothstep(0.28, 0.82, wave.g * ripple.g);
        diffuseColor.rgb = mix(seaColor, vec3(0.84, 0.96, 0.94), 0.84 * foam) + light * 0.22;
        diffuseColor.a = 0.60 + 0.33 * deep + foam * 0.28;
      `).replace('#include <normal_fragment_maps>', surfaceRelief)
        .replace('#include <envmap_fragment>', `
          #include <envmap_fragment>
          vec3 eye = normalize(vViewPosition);
          float rim = 1. - clamp(dot(eye, normal), 0., 1.);
          float reflection = .043 + .48 * rim * rim * rim;
          outgoingLight = mix(outgoingLight, vec3(.49, .69, .82), reflection * (1. - foam));
        `);
    };
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(size + 400, size + 400), material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(size / 2, sea, size / 2);
    this.mesh.name = 'water';
    this.mesh.receiveShadow = true;
    this.update(0);
  }

  update(seconds: number) {
    // Keep geometry below the ford and fishing markers. Only the shader moves.
    this.time.value = seconds;
    // Buildings can level several footprints between frames. Upload just once.
    if (this.version === this.ground.version) return;
    this.version = this.ground.version;
    const bytes = this.depth.image.data!;
    for (let i = 0; i < this.ground.count; i++) {
      bytes[i] = Math.max(0, Math.min(255, Math.round((this.sea - this.ground.getY(i) + 0.25) * 255)));
    }
    this.depth.needsUpdate = true;
  }
}
