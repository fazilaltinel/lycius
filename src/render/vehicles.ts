import * as THREE from 'three';
import { fit } from './assets';
import { BRONZE, CAP, DARK_WOOD, GUNMETAL, IRON, KHAKI, OLIVE, WOOD, model, part } from './kit';

type G = THREE.BufferGeometry;
type Vehicle = 'wagon' | 'truck' | 'scout' | 'car';
const RUBBER = '#292928', RIM = '#747761', GLASS = '#40545b', CANVAS = '#b4a380', PIPE = '#393732';
const box = (x: number, y: number, z: number, w: number, h: number, d: number) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const disk = (x: number, y: number, z: number, r: number, w: number) =>
  new THREE.CylinderGeometry(r, r, w, 12).rotateZ(Math.PI / 2).translate(x, y, z);

// Darken the chassis and dust the lower edges once, before the parts are merged.
function weather(g: G) {
  const { position: p, color: c } = g.attributes;
  const earth = new THREE.Color('#8b6f4e');
  const tint = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const height = p.getY(i);
    const grain = Math.sin(42 * p.getX(i) + 31 * p.getZ(i) + 27 * height);
    const dirt = Math.max(0, 1 - 5 * height);
    tint.fromBufferAttribute(c, i).multiplyScalar(0.69 + Math.min(0.47, height) + 0.046 * grain);
    tint.lerp(earth, dirt * (0.16 + grain * 0.065));
    c.setXYZ(i, tint.r, tint.g, tint.b);
  }
}

/** Give the imported tracked vehicles the same road dust and metal finish as the transports. */
export function tracked(n: G[], t: G[], late: boolean) {
  if (!fit(n, t, late ? 'q/tanks/tank2' : 'q/tanks/tank0', 0, 0,
    late ? 1.22 : 1.14, -1, late ? 0.8 : 0.75, -Math.PI / 2)) return false;
  n.forEach(weather);
  return true;
}

// All wheels stay in the body draw. The depth pass uses the same pivots as the painted pass.
function rolling(material: THREE.Material) {
  material.customProgramCacheKey = () => 'transport-wheels';
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec2 hub; attribute float roll;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', `
        vec3 transformed = position;
        if (hub.x > 0.) {
          float c = cos(roll), s = sin(roll);
          transformed.yz = hub + mat2(c, -s, s, c) * (position.yz - hub);
        }
      `);
  };
}

/** Covered wagons and motor transports, with one team trim batch and one body batch per type. */
export function transport(parent: THREE.Object3D, kind: Vehicle) {
  const wagon = kind === 'wagon', truck = kind === 'truck', scout = kind === 'scout';
  const n: G[] = [], t: G[] = [];
  const panel = (color: string, x: number, y: number, z: number, w: number, h: number, d: number) =>
    n.push(part(box(x, y, z, w, h, d), color));
  const r = wagon ? 0.152 : truck ? 0.101 : scout ? 0.103 : 0.122;
  const half = wagon ? 0.204 : truck ? 0.202 : scout ? 0.185 : 0.235;
  const length = wagon ? 0.78 : truck ? 1.14 : scout ? 0.81 : 1;
  const w = half * 2;
  const base = r + 0.059;
  const axle = length * 0.32;
  panel(wagon ? DARK_WOOD : GUNMETAL, 0, base, 0, w * 0.91, 0.084, length);
  if (wagon || truck) {
    const z = wagon ? 0 : 0.24, depth = wagon ? 0.76 : 0.64;
    const top = base + 0.21;
    for (const side of [-1, 1]) {
      const x = side * (half - 0.022);
      for (let i = 0; i < 3; i++) panel(wagon ? WOOD : OLIVE, x, base + 0.066 + 0.054 * i, z, 0.024, 0.049, depth);
      for (const a of [-0.44, 0, 0.44]) panel(wagon ? DARK_WOOD : RIM, x * 1.08, base + 0.123, z + depth * a, 0.026, 0.176, 0.033);
      if (wagon) panel(WOOD, side * 0.117, base - 0.012, -0.498, 0.027, 0.029, 0.423);
    }
    // Sewn canvas over bowed hoops. Two bands of dyed cloth mark the owner.
    const arch = (radius: number, d: number, offset: number) =>
      new THREE.CylinderGeometry(radius, radius, d, 12, 1, true, -Math.PI / 2, Math.PI)
        .rotateX(-Math.PI / 2).translate(0, top, z + offset);
    n.push(part(arch(half, depth, 0), wagon ? CANVAS : KHAKI));
    for (const side of [-1, 1]) {
      t.push(arch(half + 0.004, 0.057, side * depth * 0.32));
      n.push(part(arch(half + 0.006, 0.018, side * depth * 0.47), DARK_WOOD));
      panel(wagon ? WOOD : OLIVE, 0, base + 0.117, z + side * depth * 0.49, w * 0.88, 0.15, 0.024);
      const end = new THREE.CircleGeometry(half, 12, 0, Math.PI);
      n.push(part(end.rotateY(side > 0 ? 0 : Math.PI).translate(0, top, z + side * depth / 2), wagon ? CANVAS : KHAKI));
    }
    t.push(box(0, top + 0.055, z + depth / 2 + 0.002, 0.074, 0.108, 0.009));
    if (wagon) panel(BRONZE, 0, base + 0.119, 0.394, 0.046, 0.061, 0.017);
  }

  if (!wagon) {
    const start = n.length;
    const paint = scout ? '#556146' : truck ? OLIVE : '#676c5f';
    const front = -length / 2, hood = base + (scout ? 0.125 : 0.177);
    const cab = truck ? -0.22 : 0.058, depth = truck ? 0.30 : scout ? 0.375 : 0.58;
    const roof = hood + (scout ? 0.157 : 0.18);
    panel(paint, 0, (base + hood) / 2, 0, w * 0.82, hood - base, length - 0.024);
    panel(PIPE, 0, hood - 0.066, front + 0.008, w * 0.53, 0.1, 0.026);
    for (let i = -3; i <= 3; i++) panel(RIM, i * 0.025, hood - 0.064, front - 0.007, 0.009, 0.088, 0.01);
    panel(GUNMETAL, 0, base + 0.018, front - 0.02, w * 1.1, 0.045, 0.05);
    panel(GLASS, 0, (hood + roof) / 2, cab - depth / 2, w * 0.83, roof - hood, 0.024);
    if (scout) {
      panel(PIPE, 0, roof, cab - depth / 2, w * 0.88, 0.016, 0.027);
      panel(PIPE, 0, roof, cab + depth / 2, w * 0.88, 0.024, 0.03);
      n.push(part(disk(0, hood + 0.048, 0.312, 0.049, w * 0.71), CANVAS));
    } else {
      panel(paint, 0, roof, cab, w * 0.9, 0.033, depth + 0.045);
      if (!truck) {
        n.push(part(new THREE.CylinderGeometry(0.112, 0.138, 0.042, 8).translate(0, roof + 0.031, cab + 0.054), RIM));
        panel(PIPE, 0, roof + 0.056, cab + 0.054, 0.084, 0.018, 0.02);
      }
    }
    panel(PIPE, 0, (hood + roof) / 2, cab - depth / 2 - 0.015, 0.014, roof - hood, 0.017);
    t.push(scout ? box(0, hood + 0.002, front + 0.12, 0.095, 0.008, 0.201) :
      box(0, roof + 0.019, cab, w * 0.23, 0.012, depth + 0.042));
    for (const s of [-1, 1]) {
      const x = s * half;
      for (const a of [-1, 1]) {
        const tandem = truck && a === 1;
        panel(paint, x * 0.92, 2 * r + 0.023, a * axle - (tandem ? 0.112 : 0),
          0.114, 0.029, r * 2.55 + (tandem ? 0.224 : 0));
      }
      panel(GUNMETAL, x, base - 0.012, truck ? -0.109 : 0, 0.089, 0.022, 0.21);
      panel(PIPE, x * 0.985, hood + 0.056, cab - depth / 2, 0.079, 0.012, 0.015);
      panel(RIM, x * 1.111, hood + 0.087, cab - depth / 2, 0.045, 0.057, 0.019);
      for (let i = 0; i < 4; i++) panel(PIPE, x * 0.823, hood - 0.024, front + 0.08 + i * 0.023, 0.008, 0.037, 0.012);
      n.push(part(new THREE.CylinderGeometry(0.026, 0.03, 0.04, 8).rotateX(-Math.PI / 2)
        .translate(x * 0.732, hood - 0.046, front), '#ebd6a5'));
      panel('#963e2d', x * 0.67, base + 0.07, -front, 0.045, 0.031, 0.02);
      for (const a of [-1, 1]) panel(paint, x * 0.815, (hood + roof) / 2, cab + a * depth / 2, 0.027, roof - hood, 0.043);
      if (!scout) {
        panel(GLASS, x * 0.79, roof - 0.078, cab, 0.023, 0.104, depth - 0.032);
        panel(paint, x * 0.8, hood + 0.025, cab, 0.035, 0.062, depth);
        panel(paint, x * 0.82, roof - 0.079, cab, 0.028, 0.15, 0.056);
      } else panel(DARK_WOOD, x * 0.49, hood + 0.037, cab + 0.047, 0.124, 0.128, 0.054);
      t.push(box(x * 0.828, hood - 0.019, cab, 0.023, 0.044, depth));
      panel(IRON, x * 0.897, hood - 0.017, cab + depth * 0.29, 0.018, 0.014, 0.052);
      if (truck) panel(PIPE, x * 0.9, hood + 0.081, cab + 0.146, 0.027, 0.29, 0.026);
    }
    if (!scout) panel(paint, 0, (roof + hood) / 2, cab + depth / 2, w * 0.83, roof - hood, 0.029);
    // Rake the windscreen and narrow the upper cabin, most strongly on the armoured car.
    const taper = (g: G) => {
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = THREE.MathUtils.clamp((p.getY(i) - hood) / (roof - hood), 0, 1);
        p.setX(i, p.getX(i) * (1 - k * (scout || truck ? 0.07 : 0.23)));
        if (p.getZ(i) < cab) p.setZ(i, p.getZ(i) + k * (truck ? 0.026 : scout ? 0.055 : 0.092));
      }
    };
    for (let i = start; i < n.length; i++) taper(n[i]);
    t.slice(truck ? 3 : 0).forEach(taper);
    if (!truck) n.push(part(disk(0, hood, 0, r, 0.064).rotateY(Math.PI / 2).translate(0, 0, -front), RUBBER));
  }

  const pivots: number[] = [];
  for (const g of n) for (let i = 0; i < g.attributes.position.count; i++) pivots.push(0, 0);
  for (const z of truck ? [-axle, axle - 0.224, axle] : [-axle, axle]) {
    for (const side of [-1, 1]) {
      const x = side * half, start = n.length;
      if (wagon) {
        n.push(part(new THREE.TorusGeometry(r - 0.016, 0.017, 5, 14).rotateY(Math.PI / 2).translate(x, r, z), DARK_WOOD));
        for (let i = 0; i < 5; i++) n.push(part(new THREE.BoxGeometry(0.019, r * 1.82, 0.014)
          .rotateX(i * Math.PI / 5).translate(x, r, z), WOOD));
      } else {
        n.push(part(disk(x, r, z, r, 0.081), RUBBER));
        n.push(part(disk(x + side * 0.042, r, z, r * 0.61, 0.011), RIM));
        panel(PIPE, x + side * 0.051, r, z, 0.009, r, 0.022);
      }
      n.push(part(disk(x + side * 0.032, r, z, r * 0.24, 0.054), wagon ? BRONZE : PIPE));
      for (let j = start; j < n.length; j++) for (let i = 0; i < n[j].attributes.position.count; i++) pivots.push(r, z);
    }
  }
  n.forEach(weather);
  const vehicle = model(n, t, parent);
  const mesh = vehicle.neutral;
  mesh.geometry.setAttribute('hub', new THREE.Float32BufferAttribute(pivots, 2));
  const angle = new THREE.InstancedBufferAttribute(new Float32Array(CAP), 1);
  mesh.geometry.setAttribute('roll', angle);
  mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  rolling(mesh.customDepthMaterial);
  rolling(mesh.material as THREE.Material);
  return Object.assign(vehicle, { angle, radius: r });
}
