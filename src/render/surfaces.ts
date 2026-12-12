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
      meadow: { value: new THREE.Color(look.lush) },
      snowGround: { value: climate === 'snow' ? 1 : 0 },
      scree: { value: new THREE.Color(look.rock) },
      sand: { value: new THREE.Color(look.ground[Terrain.Beach]) },
      sea: { value: waterY },
    });
    shader.vertexShader = 'attribute vec2 cover; varying vec2 vCover; varying vec4 vLand;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vCover = cover;
      vLand = vec4(position, normal.y);`);
    shader.fragmentShader = `
      varying vec4 vLand;
      uniform sampler2D detail;
      varying vec2 vCover;
      uniform vec3 soil, scree, sand, meadow;
      uniform float snowGround;
      uniform float sea, textureStrength;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 p = vLand.xz;
      vec3 field = texture2D(detail, p / 31.0).rgb;
      vec3 turf = texture2D(detail, mat2(0.8, 0.6, -0.6, 0.8) * p / 6.3).rgb;
      vec3 fine = texture2D(detail, p / 2.15).rgb;
      float patchiness = field.r * 0.60 + turf.r * 0.26 + fine.b * 0.14;
      float bare = smoothstep(0.54, 0.77, patchiness);
      float scatter = (field.r - .5) * .33 + (turf.g - .5) * .25;
      float woods = smoothstep(.02,.87,vCover.x + scatter);
      float jagged = max(smoothstep(.012,.065,1. - vLand.w), smoothstep(.09,.77,vCover.y + scatter));
      float height = vLand.y - sea;
      float bank = height + (turf.r - .5) * .115 + (fine.g - .5) * .034;
      float coast = 1. - smoothstep(.07,.255,bank);
      float shingle = smoothstep(.5,.8,turf.r * .58 + field.g * .42);
      float flecks = smoothstep(.68,.92,fine.b) * shingle;
      vec3 base = mix(diffuseColor.rgb, soil, bare * .71);
      base = mix(base, meadow, .31 * (1. - smoothstep(.21,.48,patchiness)) * (1. - woods));
      base = mix(base, soil * vec3(.62,.51,.43), woods * (.16 + .46 * shingle) * (1. - snowGround));
      base = mix(base, sand * (1. - .14 * shingle), coast * smoothstep(-.22,.0,height));
      base = mix(base, scree, jagged * smoothstep(.08,.35,height) * (1. - .65 * snowGround));
      base *= 1. - .22 * flecks * (coast + jagged);
      base *= 1. - .15 * woods;
      float relief = textureStrength * ((.013 + jagged * .046) * turf.g + .009 * fine.b + .035 * turf.r + .021 * flecks);
      float grain = (field.b - 0.5) * 0.29 + (turf.b - 0.5) * 0.40 + (fine.b - 0.5) * 0.26;
      float fissures = (turf.g - 0.6) * (0.11 + 0.55 * jagged);
      float wet = 0.56 + 0.44 * smoothstep(.025, .143, bank);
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
        // Fade out the seabed before the finite terrain gives way to sky under the water.
        vec2 edge = min(vSea, side - 1. - vSea);
        float openSea = 1. - smoothstep(.45, 4., min(edge.x, edge.y));
        depth = mix(depth, .68, openSea);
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
        float wavelet = .5 + .5 * sin(1.58 * tide + swell.r * 4.3 + 23. * depth);
        float fringe = 1. - smoothstep(.006,.072,abs(wash - .024));
        float breaker = 1. - smoothstep(.007,.048,abs(wash - .11 - .047 * wavelet));
        float lace = smoothstep(.23,.78,wave.g * ripple.g + .12 * ripple.b);
        float foam = (fringe + .58 * breaker * wavelet) * lace;
        float caustic = smoothstep(.69,.94,ripple.g * wave.g) * (1. - deep);
        diffuseColor.rgb = mix(seaColor, vec3(.84,.96,.94), .79 * foam) + light * .22 + .092 * caustic;
        float retreat = smoothstep(-.024,.054,wash + .013 * (ripple.g - .5));
        diffuseColor.a = mix(min(1., (.53 + .40 * deep) * retreat + foam * .51), 1., openSea);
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
