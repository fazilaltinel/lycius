import * as THREE from 'three';
import { sound } from '../audio/sound';
import { ENTITY_DEFS, EntityKind as K } from '../data/entities';
import { setOwnerColors } from '../data/players';
import { hash2 } from '../sim/rng';
import { GameScene } from './scene';
import { Procession } from './procession';
import { ageAt, BATTLE_END, BATTLE_START, BEAT, LOTS, ramp, SETTLE, valleyMap, valleyView, X, Z } from './valley';

const TICK_MS = 100;
const { degToRad } = THREE.MathUtils;

/** One continuous aerial journey from the founding of the capital to the living harbour. */
export class Backdrop {
  private canvas = document.createElement('canvas');
  private dissolve = document.createElement('canvas');
  private grade = document.createElement('div');
  private scene!: GameScene;
  private camera = new THREE.PerspectiveCamera(34, 1, .5, 500);
  private focus = new THREE.Vector3();
  private cast = new Procession();
  private lights!: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private birds!: THREE.InstancedMesh;
  private frame = 0;
  private last = 0;
  private tick = -1;
  private elapsed = import.meta.env.DEV ? Math.max(0, Number(new URLSearchParams(location.search).get('film')) || 0) : 0;
  private age = -1;
  private fighting = false;
  private captured = false;
  private lastVolley = -1;
  private disposed = false;
  private light = {
    sun: new THREE.Vector3(), sunColor: new THREE.Color(), sunIntensity: 0,
    sky: new THREE.Color(), ground: new THREE.Color(), ambient: 0,
  };
  private tone = new THREE.Color();

  constructor(assetsReady: Promise<unknown>) {
    this.canvas.id = 'backdrop';
    this.grade.id = 'intro-grade';
    this.dissolve.id = 'intro-dissolve';
    document.body.prepend(this.canvas, this.dissolve, this.grade);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    void assetsReady.then(() => {
      if (this.disposed) return;
      setOwnerColors([0, 1]);
      const renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
      const s = this.scene = new GameScene(this.canvas, valleyMap(), renderer);
      s.fog.enabled = false;
      s.entities.capitals.add(1000);
      s.entities.playerRegions = [1, 3];
      s.setCinematicSky('#89b4cc', '#f7dcc0', 94, 164);
      this.birds = flock();
      this.lights = lamps(s);
      s.scene.add(this.birds, this.lights);
      this.dissolve.width = 0;
      this.resize();
      window.addEventListener('resize', this.resize);
      this.frame = requestAnimationFrame(this.loop);
    });
  }

  private resize = () => {
    const w = window.innerWidth, h = window.innerHeight;
    // Centre the valley in the unobstructed part of the screen.
    this.camera.setViewOffset(w, h, -Math.min(186, Math.round(w * .24)), 0, w, h);
    this.scene.resize();
  };

  private loop = (now: number) => {
    this.frame = requestAnimationFrame(this.loop);
    const ms = this.last ? now - this.last : 0;
    if (this.last && ms < 1000 / 30 - 1) return;
    const dt = Math.min(.10, ms / 1000);
    this.last = now;
    // A hidden tab or the first shader compilation must not skip the battle.
    this.elapsed += dt;
    const b = this.elapsed / BEAT;
    const view = valleyView(b);
    const fighting = b >= BATTLE_START && b < BATTLE_END;
    const change = view.age !== this.age || fighting !== this.fighting;
    const s = this.scene;
    const next = Math.floor(this.elapsed * 1000 / TICK_MS);
    if (next !== this.tick || change) {
      this.tick = next;
      this.age = view.age;
      this.fighting = fighting;
      s.entities.playerAges[0] = s.entities.playerAges[1] = this.age;
      this.cast.sample(b, this.age);
      s.entities.applySnapshot(this.cast.buffer, this.cast.count, now);
      this.effects(b);
    }
    const pitch = degToRad(view.pitch), radius = Math.cos(pitch) * view.distance;
    this.focus.set(X + view.x, 5.3, Z + view.z);
    this.camera.position.set(Math.sin(view.angle) * radius, Math.sin(pitch) * view.distance, Math.cos(view.angle) * radius).add(this.focus);
    this.camera.lookAt(this.focus);
    this.daylight(b, view.night, view.distance);
    fly(this.birds, this.elapsed);
    s.renderCinematic(this.camera, this.focus, dt, now, TICK_MS, this.light);
    if (!this.canvas.classList.contains('live')) {
      this.canvas.classList.add('live');
      setTimeout(() => document.getElementById('intro-poster')?.remove(), 1200);
    }
    // Capture the outgoing frame while its WebGL drawing buffer is still valid.
    // Only transitions need a copy. There is never a second active 3D scene.
    const nextBeat = b + .1 / BEAT;
    if (!this.captured && (ageAt(nextBeat) !== this.age || (nextBeat >= BATTLE_START && nextBeat < BATTLE_END) !== fighting)) {
      if (!this.dissolve.width) {
        this.dissolve.width = this.canvas.width;
        this.dissolve.height = this.canvas.height;
      }
      const ctx = this.dissolve.getContext('2d');
      if (ctx) {
        ctx.drawImage(this.canvas, 0, 0, this.dissolve.width, this.dissolve.height);
        this.captured = true;
      }
    }
    if (change && ms > 0 && this.captured) {
      this.captured = false;
      const fade = this.dissolve.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 550, easing: 'ease-in-out' });
      if (this.age === 7) fade.onfinish = () => { this.dissolve.width = 0; };
    }
  };

  private daylight(b: number, night: number, distance: number) {
    const morning = ramp(b, 0, 18), sunset = ramp(b, 36, 58);
    const l = this.light, tone = this.tone;
    const day = morning - sunset;
    l.sun.set(-68 + sunset * 132, 21 + day * 50 + night * 18, -46 + 80 * Math.sin(Math.PI * Math.min(1, b / SETTLE))).setLength(95);
    l.sunColor.set('#ffba78').lerp(tone.set('#fff0da'), day).lerp(tone.set('#95bdf9'), night);
    l.sunIntensity = (3.4 + day * .18) * (1 - .77 * night);
    l.sky.set('#ffdfbb').lerp(tone.set('#deefff'), day).lerp(tone.set('#839cde'), night);
    l.ground.set('#a18561').lerp(tone.set('#343953'), night);
    l.ambient = 1.52 - .6 * night;
    const haze = this.scene.scene.fog as THREE.Fog;
    haze.color.set('#fcd7a4').lerp(tone.set('#cee1e6'), day).lerp(tone.set('#344e71'), night);
    haze.near = distance - 13 + 9 * day;
    haze.far = distance + 52 + 25 * day;
    const lamps = ramp(b, 62, SETTLE) * night;
    this.lights.visible = lamps > .02;
    this.lights.material.opacity = Math.min(1, lamps * 1.45);
  }

  private effects(b: number) {
    const s = this.scene, fx = s.effects;
    if (this.tick % 3 === 0) {
      for (const [kind, x, z, born] of LOTS) {
        if (born + 2 > b || kind !== K.City && kind !== K.Factory) continue;
        const factory = kind === K.Factory;
        fx.plume(X + x + .85, s.groundY(X + x, Z + z) + 2.2, Z + z - .6,
          factory ? '#716963' : '#f2e1c8', factory ? 1.6 : .75, factory ? 6 : 3);
      }
    }
    if (b >= BATTLE_END - 3 && b < BATTLE_END + 2 && this.tick % 2 === 0) {
      for (let i = 0; i < 6; i++) {
        const x = X + (hash2(this.tick, i, 1) - .5) * 39;
        const z = Z + 6 + hash2(this.tick, i, 2) * 18;
        fx.plume(x, s.groundY(x, z) + 1, z, '#d4bc95', 4.4, 5);
      }
    }
    if (!this.fighting || b < BATTLE_START + 2) return;
    if (b > BATTLE_START + 6 && this.tick % 2 === 0) {
      const x = X - 1 + 3 * (hash2(this.tick, 0, 61) - .5);
      const z = Z + 5 + 20 * hash2(this.tick, 0, 62);
      fx.plume(x, s.groundY(x, z) + .4, z, '#d4bc95', 1.8, 1.4);
    }
    const wave = Math.floor(b * 2);
    if (wave === this.lastVolley) return;
    this.lastVolley = wave;
    const side = wave % 2;
    for (let j = 0; j < 14; j++) {
      const { id, target, siege } = this.cast.volley(side, wave, j);
      const e = s.entities.ents.get(id);
      if (!e) continue;
      fx.shot(siege ? 'stone' : 'arrow', siege ? 'sling' : 'bow', id, e.rx, e.rz, target, siege ? 13 : 7, TICK_MS);
    }
    sound.setListener(X, Z - 24, 50);
    sound.play(b > BATTLE_START + 8 ? 'sword' : 'bow', { x: X + (side ? 6 : -6), z: Z + 15 }, 580);
    if (wave % 4 === 0) sound.play('blast', { x: X, z: Z + 18 });
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    window.removeEventListener('resize', this.resize);
    this.scene?.dispose();
    this.scene?.renderer.dispose();
    this.scene?.renderer.forceContextLoss();
    this.canvas.remove();
    this.dissolve.remove();
    this.grade.remove();
    document.getElementById('intro-poster')?.remove();
  }
}

/** Street lights share one point cloud. No extra shadow maps or lights per building. */
function lamps(scene: GameScene) {
  const positions: number[] = [];
  for (const [kind, x, z] of LOTS) {
    if (kind === K.Farm || kind === K.Mine) continue;
    const r = ENTITY_DEFS[kind].footprint * .5;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        if (i !== 0 && i !== 4 && hash2(x * 2, z * 2, i + side) < .4) continue;
        const px = X + x + (i - 2) * r * .44, pz = Z + z + side * r;
        positions.push(px, scene.groundY(px, pz) + .42, pz);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const map = document.createElement('canvas');
  map.width = map.height = 64;
  const ctx = map.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fffada');
  g.addColorStop(.16, '#ffc462');
  g.addColorStop(.29, 'rgba(255,142,41,.38)');
  g.addColorStop(1, 'rgba(255,107,20,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const texture = new THREE.CanvasTexture(map);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Points(geo, new THREE.PointsMaterial({ size: 2.4, map: texture, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false }));
}

function flock() {
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0.08, -0.55, 0.12, -0.1, 0, 0, -0.08,
    0, 0, 0.08, 0, 0, -0.08, 0.55, 0.12, -0.1,
  ], 3));
  wing.computeVertexNormals();
  const birds = new THREE.InstancedMesh(wing, new THREE.MeshBasicMaterial({ color: '#2a241e', side: THREE.DoubleSide }), 14);
  birds.frustumCulled = false;
  return birds;
}

const birdPose = {
  mat: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(),
  s: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0),
};

function fly(birds: THREE.InstancedMesh, t: number) {
  const { mat, q, p, s, up } = birdPose;
  for (let i = 0; i < 14; i++) {
    const flock = i < 7 ? 0 : 1;
    const k = i % 7;
    // Each flock crosses the town on a long loop; birds hold a loose V.
    const period = 26 + flock * 7;
    const u = ((t + flock * 11) % period) / period;
    const dir = flock ? -0.6 : 0.9;
    const along = (u - 0.5) * 150;
    const side = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.9;
    const back = Math.ceil(k / 2) * 0.8;
    const hx = Math.cos(dir), hz = Math.sin(dir);
    p.set(
      X + hx * (along - back) - hz * side,
      14 + flock * 3 + Math.sin(t * 0.7 + k) * 0.3,
      Z + hz * (along - back) + hx * side,
    );
    q.setFromAxisAngle(up, -dir + Math.PI / 2);
    const flap = 0.35 + Math.abs(Math.sin(t * 7 + i * 1.3)) * 1.1;
    mat.compose(p, q, s.set(1, flap, 1));
    birds.setMatrixAt(i, mat);
  }
  birds.instanceMatrix.needsUpdate = true;
}
