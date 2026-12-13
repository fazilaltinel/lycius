import * as THREE from 'three';
import { DepositKind, Terrain } from '../data/terrain';
import type { MapData } from '../sim/mapgen';
import { hash2 } from '../sim/rng';
import { climateLook } from './climate';
import { detailTile, surfaceRelief } from './surfaces';

// Uneven bedding planes cut back towards a broken summit. One shape also serves
// for the fragments at the foot of a ridge and the flatter pebbles by the sea.
function cleftRock() {
  const vertices: number[] = [], indices: number[] = [];
  const rings = [[-.52, 1.06], [.16, .93], [.46, .8], [.52, .68], [.83, .55], [.96, .35]];
  const sides = 7;
  for (const [j, [y, width]] of rings.entries()) for (let i = 0; i < sides; i++) {
    const a = (i + .29 * hash2(i, 4, 5)) * Math.PI * 2 / sides;
    const r = width * (.78 + hash2(i, 5, 2) * .33 + hash2(i, j, 8) * .14);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    vertices.push(x + .24 * y, y + .18 * x + .082 * hash2(i, 0, 6), z);
    const left = j * sides + i, right = j * sides + (i + 1) % sides;
    if (j) indices.push(left - sides, left, right, left - sides, right, right - sides);
    if (j === rings.length - 1) indices.push(left, rings.length * sides, right);
  }
  vertices.push(.18, 1.086, -.09);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function rockMaterial(winter: boolean, ore: boolean) {
  const mat = new THREE.MeshLambertMaterial({ flatShading: true });
  mat.customProgramCacheKey = () => 'outcrop';
  mat.onBeforeCompile = shader => {
    shader.uniforms.grain = { value: detailTile() };
    shader.uniforms.snow = { value: winter && !ore ? 1 : 0 };
    shader.uniforms.ore = { value: ore ? 1 : 0 };
    shader.vertexShader = 'varying vec4 vStone;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vStone = vec4((instanceMatrix * vec4(position, 1.)).xyz, position.y);
    `);
    shader.fragmentShader = 'varying vec4 vStone; uniform sampler2D grain; uniform float snow, ore;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 p = vStone.xz + vStone.y * vec2(.43, .81);
        vec3 n = texture2D(grain, p * .37).rgb;
        vec3 grit = texture2D(grain, p * 1.6).rgb;
        float bedding = vStone.y + dot(vStone.xz, vec2(.114,.073)) + n.r * .124;
        float seam = abs(fract(bedding * 4.1) - .5);
        float line = (1. - smoothstep(.01,.14,seam)) * (1. - smoothstep(.05,.33,fwidth(bedding) * 4.1));
        float vein = smoothstep(.59,.86,n.g * .65 + grit.r * .46) * ore;
        float face = .65 + n.r * .38 + grit.b * .43 - .28 * line;
        vec3 rock = mix(diffuseColor.rgb * face, vec3(.56,.60,.61), vein);
        float ice = snow * smoothstep(.44,.83,vStone.w + n.r * .37 + grit.r * .1);
        diffuseColor.rgb = mix(rock, vec3(.76,.84,.91) * face, ice) * (.54 + .46 * smoothstep(-.06,.44,vStone.w));
        float relief = .014 * n.g + .006 * grit.r - .008 * line;
      `).replace('#include <normal_fragment_maps>', surfaceRelief);
  };
  return mat;
}

/** Build low ridgelines over impassable mountain tiles and keep ore distinct from ordinary rock. */
export function outcrops(map: MapData, height: (map: MapData, x: number, z: number) => number,
  waterY: number, register: (mesh: THREE.InstancedMesh, index: number, x: number, z: number, radius: number) => void,
  oil: THREE.Group) {
  const group = new THREE.Group();
  const look = climateLook(map.climate), size = map.size;
  const ridges: number[] = [], beaches: number[] = [], fords: number[] = [];
  for (let i = 0; i < map.terrain.length; i++) {
    if (map.terrain[i] === Terrain.Ford) fords.push(i);
    if (map.terrain[i] === Terrain.Mountain) ridges.push(i);
    const land = map.terrain[i] >= Terrain.Beach && map.terrain[i] <= Terrain.Hill;
    if (!land) continue;
    const bank = map.terrain[i - size] <= Terrain.Shallows || map.terrain[i + size] <= Terrain.Shallows ||
      (i % size !== 0 && map.terrain[i - 1] <= Terrain.Shallows) ||
      (i % size !== size - 1 && map.terrain[i + 1] <= Terrain.Shallows);
    if (hash2(i, map.seed, 835) < (bank ? .32 : map.terrain[i] === Terrain.Beach ? .11 : 0)) beaches.push(i);
  }
  const ores = map.deposits.filter(d => d.kind === DepositKind.Ore);
  const shape = cleftRock();
  const mat = new THREE.Matrix4(), tint = new THREE.Color();
  function batch(name: string, count: number, ore = false, parent = group) {
    const mesh = new THREE.InstancedMesh(shape, rockMaterial(look.snowPeaks, ore), count);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    if (count) parent.add(mesh);
    return mesh;
  }
  function place(mesh: THREE.InstancedMesh, x: number, z: number, angle: number, w: number, h: number,
    depth: number, color: string, shade: number, y = height(map,x,z) - .012) {
    const c = Math.cos(angle), s = Math.sin(angle);
    mat.set(c*w,0,s*depth,x, 0,h,0,y, -s*w,0,c*depth,z, 0,0,0,1);
    mesh.setColorAt(mesh.count, tint.set(color).multiplyScalar(shade));
    mesh.setMatrixAt(mesh.count++, mat);
  }
  const cliffs = batch('Ridges', ridges.length * 3);
  for (const i of ridges) {
    const x = i % size, z = Math.floor(i / size);
    const east = x < size - 1 && map.terrain[i + 1] === Terrain.Mountain;
    const west = x > 0 && map.terrain[i - 1] === Terrain.Mountain;
    const north = map.terrain[i - size] === Terrain.Mountain, south = map.terrain[i + size] === Terrain.Mountain;
    const enclosed = Number(east) + Number(west) + Number(north) + Number(south);
    const angle = (east && west ? 0 : north && south ? 1.57 : hash2(x, z, 51) * 3.14) + hash2(x, z, 53) * .59;
    const h = (.26 + enclosed * .188) * (.65 + hash2(x, z, 17) * .72);
    const cx = x + .36 + hash2(x, z, 52) * .28, cz = z + .36 + hash2(x, z, 54) * .28;
    place(cliffs, cx, cz, angle, .8, h, .56, look.rock, .74 + .37 * hash2(x, z, 4));
    for (let j = 0; j < 2; j++) {
      const a = angle + j * Math.PI + .88;
      place(cliffs, cx + Math.cos(a) * .42, cz + Math.sin(a) * .42, angle + .35 * j,
        .43, h * (.27 + hash2(x, z, j) * .52), .27, look.rock, .67 + .44 * hash2(i, j, 65));
    }
  }
  const gravel = batch('Beach stones', beaches.length * 4);
  gravel.castShadow = false;
  for (const i of beaches) {
    const x = i % size, z = Math.floor(i / size);
    for (let j = 0; j < 4; j++) {
      const px = x + .18 + hash2(i, j, 11) * .64, pz = z + .18 + hash2(i, j, 12) * .64;
      const r = .042 + hash2(i, j, 14) * .125;
      place(gravel, px, pz, hash2(i, j, 15) * 6, r, r * .51, r * .72, look.rock, .56 + .69 * hash2(i, j, 16));
      register(gravel, gravel.count - 1, px, pz, r);
    }
  }
  // The crossing must be legible from far away even when the shallows are in shade.
  const crossing = batch('Ford stones', fords.length * 6);
  crossing.castShadow = false;
  for (const i of fords) {
    const x = i % size, z = Math.floor(i / size);
    for (let j = 0; j < 6; j++) {
      const px = x + .12 + hash2(i, j, 62) * .76, pz = z + .12 + hash2(i, j, 63) * .76;
      const r = (.72 + hash2(i, j, 64) * .58) * (j < 2 ? .235 : .09);
      const y = Math.max(waterY, height(map, px, pz)) - r * .07;
      place(crossing, px, pz, hash2(i, j, 65) * 6.28, r, .51 * r, r * .8,
        '#cfc4ad', .76 + .49 * hash2(i, j, 66), y);
    }
  }
  // Two uneven clusters of fractured shale at the seep, cleared by foundations.
  const seeps = map.deposits.filter(d => d.kind === DepositKind.Oil && map.terrain[d.y * size + d.x] > Terrain.Shallows);
  const shale = batch('Oil shale', seeps.length * 14, false, oil);
  shale.castShadow = false;
  for (const d of seeps) {
    const start = hash2(d.x, d.y, 65) * 6.28;
    for (let j = 0; j < 14; j++) {
      const a = start + (j < 8 ? 0 : 2.74) + (hash2(d.x, j, 17) - .5) * 1.38;
      const r = .72 + .35 * hash2(d.y, j, 24);
      const x = d.x + .5 + Math.cos(a) * r, z = d.y + .5 + Math.sin(a) * r * .82;
      const w = j % 4 ? .04 + hash2(d.x, j, 44) * .067 : .16 + hash2(d.y, j, 66) * .073;
      place(shale, x, z, a + 1.4, w, w * .59, w * .68, look.rock, .47 + .43 * hash2(d.y, j, 31));
      register(shale, shale.count - 1, x, z, w);
    }
  }
  const mineral = batch('Ore', ores.length * 9, true);
  for (const d of ores) {
    const direction = hash2(d.x, d.y, 66) * 6.28;
    for (let j = 0; j < 9; j++) {
      const a = direction + j * 2.4, r = j ? j < 4 ? .43 : .73 : 0;
      const w = j ? j < 4 ? .35 : .16 : .58;
      place(mineral, d.x + .5 + r * Math.cos(a), d.y + .5 + r * Math.sin(a), direction + .54 * j,
        w, w * (.94 + hash2(j, d.y, 83) * .7), w * .78, '#71879b', .69 + .56 * hash2(d.x, j, 13));
    }
  }
  return group;
}
