import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from '../sim/rng';
import { DARK_WOOD, IRON, part, WOOD } from './kit';

type G = THREE.BufferGeometry;
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: string) =>
  part(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);

function cart() {
  const g = [box(.41, .055, .45, 0, .13, 0, DARK_WOOD)];
  for (const s of [-1, 1]) {
    for (const z of [-.14, .14]) {
      g.push(part(new THREE.CylinderGeometry(.085, .085, .048, 9).rotateZ(Math.PI / 2)
        .translate(s * .19, .117, z), '#423d38'));
    }
    g.push(box(.44, .2, .035, 0, .24, s * .21, WOOD), box(.03, .2, .42, s * .21, .24, 0, WOOD));
    for (const x of [-.16, .16]) g.push(box(.037, .23, .033, x, .245, s * .23, '#5f605a'));
  }
  for (let i = 0; i < 8; i++) {
    g.push(part(new THREE.DodecahedronGeometry(.09 + .025 * hash2(i, 2, 1))
      .translate((i % 3 - 1) * .115, i === 4 ? .381 : .31, (Math.floor(i / 3) - 1) * .117), i % 2 ? '#696768' : '#89847b'));
  }
  return mergeGeometries(g)!;
}

function crate() {
  const g = [box(.33, .28, .31, 0, .14, 0, '#a57242')];
  for (const s of [-1, 1]) {
    g.push(box(.037, .304, .33, s * .118, .15, 0, '#65472f'));
    g.push(box(.338, .024, .33, 0, .14+s * .12, 0, '#ce9f65'));
  }
  g.push(part(new THREE.BoxGeometry(.31, .033, .014).rotateZ(.69).translate(0, .14, .161), '#d3a15d'));
  return mergeGeometries(g)!;
}

// The origin sits in the palm. The shaft extends past the grip on both sides.
function tool(head: 'rake' | 'mallet' | 'pick') {
  const rake = head === 'rake';
  const g = [part(new THREE.CylinderGeometry(.014, .016, rake ? .82 : .48, 6)
    .translate(0, rake ? .19 : .13, 0), '#ad7946')];
  if (rake) {
    g.push(box(.28, .034, .045, 0, .59, 0, DARK_WOOD));
    for (let i = -2; i <= 2; i++) g.push(box(.015, .024, .079, i * .057, .59, .053, IRON));
  } else if (head === 'pick') {
    for (const s of [-1, 1]) {
      g.push(part(new THREE.CylinderGeometry(.009, .042, .165, 6).rotateX(s * 1.83)
        .translate(0, .308, s * .078), '#788186'));
    }
  } else g.push(box(.081, .091, .18, 0, .33, 0,'#604b39'), box(.084, .093, .052, 0, .33, .077, IRON));
  return mergeGeometries(g)!;
}

function hedge() {
  const g: G[] = [];
  for (let i = 0; i < 7; i++) {
    const x = i * .132 - .4, h = .11 + hash2(i, 5, 6) * .13;
    g.push(part(new THREE.DodecahedronGeometry(.169).scale(.93, 1, .75)
      .rotateY(i).translate(x, h * .53, 0), '#4f6033'));
    for (let j = 0; j < 3; j++) {
      g.push(part(new THREE.IcosahedronGeometry(.097 + hash2(i, j, 7) * .056)
        .translate(x+.045 * Math.sin(i+j), h + .04 * j, .088 * Math.cos(j * 3+i)), j === 2 ? '#99a449' : '#7d923e'));
    }
  }
  return mergeGeometries(g)!;
}

function verge() {
  const g: G[] = [];
  for (let i = 0; i < 5; i++) {
    const h = .06 + .114 * hash2(i, 2, 4);
    const x = i * .165 - .33;
    g.push(part(new THREE.DodecahedronGeometry(.13).scale(1, h * 6, .72)
      .rotateY(i).translate(x, .014, .023), i % 2 ? '#83775f' : '#afa388'));
    for (let j = 0; j < 3; j++) {
      g.push(part(new THREE.ConeGeometry(.041, .13+h, 3).rotateZ((j-1) * .48)
        .translate(x+.07, .06, -.086), j % 2 ? '#81893d' : '#acaa62'));
    }
  }
  return mergeGeometries(g)!;
}

/** A tapered body and swept, dark-tipped primaries. The wings fold at the wrist in flight. */
function bird() {
  const g = [
    part(new THREE.SphereGeometry(.046, 7, 5).scale(1, .92, 3.1),'#dedbcc'),
    part(new THREE.SphereGeometry(.041, 6, 4).translate(0, .025, -.116),'#fff7db'),
    part(new THREE.ConeGeometry(.015, .056, 4).rotateX(-Math.PI / 2).translate(0, .019, -.171),'#d9a157'),
    part(new THREE.CylinderGeometry(.074, .024, .119, 5).scale(1, 1, .14).rotateX(Math.PI / 2).translate(0, .011, .136),'#cecbbe'),
  ];
  for (const s of [-1, 1]) {
    const wing = new THREE.BufferGeometry();
    const p = [[.025, .004, -.083], [.03, .006, .095], [.17, .038, -.092], [.2, .028, .041],
      [.296, .018, -.063], [.304, .008, .028], [.467, -.002, .073]];
    const points: number[] = [];
    for (const i of [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5, 4, 5, 6]) points.push(p[i][0] * s, p[i][1], p[i][2]);
    wing.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    wing.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(30), 2));
    wing.computeVertexNormals();
    part(wing,'#c0c2be');
    for (let i = 12; i < 15; i++) wing.attributes.color.setXYZ(i, .071, .065, .059);
    g.push(wing);
  }
  return mergeGeometries(g)!;
}

/** Small props share immutable geometry across matches and menu scenes. */
const detailShapes = { cart, crate, rake: () => tool('rake'), mallet: () => tool('mallet'),
  pick: () => tool('pick'), verge, hedge, bird, fleck: () => new THREE.OctahedronGeometry(1).scale(1, .25, .56) };

const cache = new Map<keyof typeof detailShapes, G>();

/** One draw per visible prop type with a fixed upper bound on instances. */
export function detailBatch(kind: keyof typeof detailShapes, limit: number, clock: { value: number }) {
  let geo = cache.get(kind);
  if (!geo) { geo = detailShapes[kind](); cache.set(kind, geo); }
  const mat = new THREE.MeshLambertMaterial({ vertexColors: !!geo.attributes.color, flatShading: true });
  if (kind === 'bird') {
    mat.side = THREE.DoubleSide;
    mat.customProgramCacheKey = () => 'bird';
    mat.onBeforeCompile = shader => {
      shader.uniforms.seconds = clock;
      shader.vertexShader = 'uniform float seconds;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        float arm = max(0., abs(position.x) - .036);
        float wrist = max(0., arm - .17);
        float beat = seconds * 17. + instanceMatrix[3].y * 8.;
        float drive = smoothstep(-.3, .58, sin(beat * .088));
        float shoulder = .12 + .61 * drive * sin(beat);
        float tip = shoulder + .58 * drive * sin(beat - 1.4) - .14;
        transformed.y += (arm - wrist) * sin(shoulder) + wrist * sin(tip);
        transformed.x += sign(position.x) * ((arm - wrist) * (cos(shoulder)-1.) + wrist * (cos(tip)-1.));
      `);
    };
  }
  const mesh = new THREE.InstancedMesh(geo, mat, limit);
  if (kind === 'bird' || kind === 'fleck') mesh.setColorAt(0, new THREE.Color());
  mesh.name = kind;
  mesh.frustumCulled = false;
  mesh.receiveShadow = kind !== 'bird' && kind !== 'fleck';
  mesh.visible = false;
  mesh.count = 0;
  return mesh;
}
