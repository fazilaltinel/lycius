import * as THREE from 'three';
import { detailTile, surfaceRelief } from './surfaces';

// The stain stays fixed in the soil. Only the thin film, the offshore edge and
// the ripples around two small gas vents move. All distances are in tiles.
const oilFragment = `
  varying vec2 vPool, vSite;
  uniform sampler2D grain;
  uniform float elapsed;
  varying float offshore;

  vec2 vent(vec2 p, float cycle) {
    float age = fract(cycle);
    float size = .027 + .045 * smoothstep(.04, .46, age);
    vec2 n = p / size;
    float bubble = (1. - smoothstep(.82, 1., length(n))) * smoothstep(.0,.19,age) * (1. - smoothstep(.43,.48,age));
    float spot = max(0., 1. - length(n + vec2(.29,.32)) * 2.2);
    float burst = smoothstep(.43,.48,age) * (1. - smoothstep(.49,.85,age));
    float crest = length(p) - .059 - max(age - .43, 0.) * .79;
    float ring = exp(-3000. * crest * crest) * burst;
    return vec2(ring, bubble * (.055 + .83 * spot));
  }
`;

const oilColor = `
  vec2 p = vPool;
  float phase = dot(vSite, vec2(3.13, 1.85));
  float clock = elapsed + phase;
  vec2 drift = vec2(.009, .004) * elapsed;
  vec2 uv = vSite * .19 + p * vec2(.16, .22);
  vec3 field = texture2D(grain, uv - drift * .25 * offshore).rgb;
  vec3 fine = texture2D(grain, uv * 3.4).rgb;
  vec3 grit = texture2D(grain, uv * 9.7).rgb;
  vec2 curl = (field.rg - .5) * vec2(.23, .086);
  vec2 q = (p + curl) * vec2(.91 - offshore * .13, 1.12 + offshore * .24);
  q.y += .19 * sin(phase) * q.x;
  float bank = length(q) - .67 - .14 * offshore;
  // A branching outline, with pockets of exposed mud and detached droplets.
  bank += (.5 - field.r) * .57 + (.5 - fine.r) * .24 + (.5 - grit.b) * .092;
  bank += .068 * sin(5. * q.x + phase) * cos(6. * q.y);
  float aa = clamp(fwidth(bank) * .55, .009, .085);
  float wet = 1. - smoothstep(-aa, aa, bank);
  float fade = 1. - smoothstep(1.23, 1.49, max(abs(p.x), abs(p.y)));
  float soil = 1. - smoothstep(.045, .50, bank + .14 * (grit.r - .5));
  vec3 wave = texture2D(grain, p * vec2(.13,.86) + vSite - drift * 1.8).rgb;
  float film = 1. - smoothstep(-.14, .32, bank + .26 * (wave.r - .5) + .12 * (fine.g - .5));
  float alpha = fade * mix(max(wet, soil), film * (.77 + .21 * wave.r), offshore);

  vec3 flow = texture2D(grain, uv * vec2(.98, 1.75) + .21 * curl - drift).rgb;
  vec2 vents = vent(p + vec2(.22,.06) + curl * .12, clock * .31)
             + vent(p - vec2(.21,.14) + curl * .12, clock * .23 + .32);
  float ripple = vents.x * (.3 + .7 * flow.g) * (1. - offshore);
  float lip = 1. - smoothstep(.0, .06 + aa, abs(bank + .035));
  float band = bank * 13. + flow.r * 10. + field.r * 4. + .39 * sin(clock * .61);
  // Thin interference colours on the outer film, almost black in the deeper pool.
  vec3 iridescence = .5 + .5 * cos(band + vec3(.0, 2.2, 3.9));
  float sheen = smoothstep(.31,.77,flow.r) * (.28 + .72 * smoothstep(-.51,-.03,bank));
  vec3 oil = vec3(.008,.007,.009) + vec3(.011,.018,.025) * flow.g
           + sheen * (.081 + .063 * offshore) * iridescence * vec3(.84,.89,1.);
  oil += vec3(.043,.061,.073) * offshore * smoothstep(.52, .88, wave.r);
  vec3 sediment = mix(vec3(.035,.021,.013), vec3(.27,.17,.087), smoothstep(.02,.39,bank));
  sediment *= (.33 + .58 * fine.r + .85 * grit.b) * (1. - .45 * smoothstep(.69,.92,grit.g));
  float liquid = mix(wet, 1., offshore);
  diffuseColor = vec4(mix(sediment, oil, liquid), alpha);
  float relief = mix(.045 * grit.b + .029 * fine.g + .08 * bank,
                     .012 * flow.r + .006 * ripple + .008 * lip + offshore * .017 * fine.r, liquid);
`;

const reflectedSky = `
  #include <envmap_fragment>
  vec3 eye = normalize(vViewPosition);
  float grazing = 1. - clamp(dot(eye, normal), 0., 1.);
  float glint = smoothstep(.71, .91, flow.r * .53 + flow.g * .47);
  float reflection = .012 + .44 * grazing * grazing * grazing + .26 * glint;
  reflection += .079 * ripple + vents.y * (1. - offshore) + lip * .096 * flow.g;
  reflection += .12 * smoothstep(.69,.86,wave.r) * wave.g;
  outgoingLight += liquid * reflection * vec3(.56,.74,.88);
`;

/** A single instanced surface for every seep and slick. The grid follows the
 * ground's triangle diagonals, including when a nearby foundation levels it. */
export function oilSurface(sites: { x: number; y: number; wet: boolean }[], size: number,
  ground: THREE.BufferAttribute, waterY: number, time: { value: number }) {
  const plane = new THREE.PlaneGeometry(3, 3, 3, 3).rotateX(-Math.PI / 2);
  const heights = new THREE.InstancedBufferAttribute(new Float32Array(sites.length * 16), 16);
  plane.setAttribute('corners', heights);
  plane.setAttribute('atSea', new THREE.InstancedBufferAttribute(Float32Array.from(sites, s => Number(s.wet)), 1));
  const material = new THREE.MeshPhongMaterial({
    transparent: true, depthWrite: false, shininess: 88, specular: 0x555555,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });
  material.customProgramCacheKey = () => 'oil';
  material.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: detailTile() };
    shader.uniforms.elapsed = time;
    shader.vertexShader = 'attribute mat4 corners; attribute float atSea; varying vec2 vPool, vSite; varying float offshore;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        vPool = position.xz;
        vSite = instanceMatrix[3].xz;
        offshore = atSea;
        ivec2 cell = ivec2(position.xz + 1.51);
        transformed.y = corners[cell.y][cell.x];
      `);
    shader.fragmentShader = oilFragment + shader.fragmentShader
      .replace('#include <color_fragment>', oilColor)
      .replace('#include <specularmap_fragment>', 'float specularStrength = liquid * .46;')
      .replace('#include <normal_fragment_maps>', surfaceRelief)
      .replace('#include <envmap_fragment>', reflectedSky);
  };
  const mesh = new THREE.InstancedMesh(plane, material, sites.length);
  mesh.renderOrder = 3;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  sites.forEach(({ x, y }, i) => {
    mesh.setMatrixAt(i, matrix.makeTranslation(x + .5, waterY, y + .5));
  });
  let version = -1;
  function conform() {
    if (version === ground.version) return;
    version = ground.version;
    for (let i = 0; i < sites.length; i++) {
      const { x, y, wet } = sites[i];
      for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
        const index = (y + row - 1) * (size + 1) + x + col - 1;
        heights.array[i * 16 + row * 4 + col] = wet ? .014 : ground.getY(index) - waterY + .012;
      }
    }
    heights.needsUpdate = true;
  }
  conform();
  mesh.onBeforeRender = conform;
  return mesh;
}
