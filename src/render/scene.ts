import { EntityKind } from '../data/entities';
import * as THREE from 'three';
import { AnimalLayer } from './animals';
import { FX, UI } from '../data/palette';
import { MapData } from '../sim/mapgen';
import { Settings, settings } from '../ui/settings';
import { RtsCamera } from './camera';
import { EntityRenderer } from './entities';
import { Daylight } from './daylight';
import { FogLayer } from './fog';
import { MoveMarkers } from './markers';
import { BorderLayer } from './borders';
import { PlacementGhost } from './ghost';
import { Effects } from './effects';
import { RoadLayer } from './roads';
import { buildTerrain, flattenUnder, hideRuins, sampleHeight } from './terrain';
import { Water } from './surfaces';
import { footprintRect } from '../sim/placement';

export class GameScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly animals: AnimalLayer;
  readonly scene = new THREE.Scene();
  readonly camera: RtsCamera;
  readonly entities: EntityRenderer;
  readonly fog: FogLayer;
  readonly markers: MoveMarkers;
  readonly borders: BorderLayer;
  readonly ghost: PlacementGhost;
  readonly rally: THREE.Group;
  readonly effects: Effects;
  readonly roads: RoadLayer;
  private daylight: Daylight;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private water: Water;
  private trees: ReturnType<typeof buildTerrain>['trees'];
  private listeners = new AbortController();
  private pixelRatioLimit: number;
  private clockStart = performance.now();

  /** `shared`: draw with an existing renderer (the menu owns its renderer). */
  constructor(canvas: HTMLCanvasElement, readonly map: MapData, shared?: THREE.WebGLRenderer) {
    this.renderer = shared ?? new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // The full-screen menu runs continuously, including on high-density displays.
    this.pixelRatioLimit = shared ? 1.25 : 2;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.pixelRatioLimit));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene.background = new THREE.Color(UI.void);

    this.daylight = new Daylight(map.climate);
    this.hemi = this.daylight.hemi;
    this.sun = this.daylight.sun;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.scene.fog = this.daylight.haze;

    const { group: terrain, ground, water, trees, clearing } = buildTerrain(map);
    this.water = water;
    this.trees = trees;
    this.scene.add(terrain);
    this.oil = terrain.getObjectByName('oil');

    this.fog = new FogLayer(map.size, this.daylight.clouds);
    this.fog.applyAll(terrain);
    this.roads = new RoadLayer(map, (m) => this.fog.apply(m), ground);
    this.entities = new EntityRenderer(map, this.fog, this.roads.streets);
    this.entities.onNewBuilding = (kind, fx, fy) => {
      const [x0, y0, x1, y1] = footprintRect(kind, fx, fy);
      if (kind === EntityKind.OilPlatform) return; // stands in the sea: leave the sea floor alone
      flattenUnder(ground, map, x0, y0, x1, y1);
      clearing.clear(x0, y0, x1, y1);
    };
    this.scene.add(this.entities.group);
    this.fog.applyAll(this.entities.group);
    this.animals = new AnimalLayer(map, this.fog);
    this.scene.add(this.animals.group);
    this.markers = new MoveMarkers();
    this.scene.add(this.markers.group);
    this.borders = new BorderLayer(map, (m) => this.fog.apply(m));
    this.scene.add(this.borders.group);
    this.ghost = new PlacementGhost(map);
    this.scene.add(this.ghost.group);
    this.scene.add(this.roads.group);
    this.effects = new Effects(map, this.entities);
    this.scene.add(this.effects.group);
    this.rally = rallyFlag();
    this.rally.visible = false;
    this.scene.add(this.rally);

    const { signal } = this.listeners;
    this.camera = new RtsCamera(shared ? null : canvas, map.size, signal);
    this.unwatch = settings.watch((s) => this.applySettings(s));
    // Backdrop owns the menu resize listener.
    if (!shared) {
      this.resize();
      window.addEventListener('resize', () => this.resize(), { signal });
    }
  }

  private unwatch: () => void;
  private resolution = 1;
  /** Dynamic resolution: a scale under 1 while the frame rate struggles (see adapt). */
  private dynScale = 1;
  private autoRes = true;
  private frameAcc = 0;
  private frameN = 0;
  private calmFor = 0;

  private applySettings(s: Settings) {
    this.camera.edgeScroll = s.edgeScroll;
    this.camera.panSpeed = s.panSpeed;
    if (this.sun.castShadow !== s.shadows || this.renderer.shadowMap.enabled !== s.shadows) {
      this.renderer.shadowMap.enabled = s.shadows;
      this.sun.castShadow = s.shadows;
      // Materials compile shadow code: rebuild them.
      this.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!m) return;
        for (const mat of Array.isArray(m) ? m : [m]) mat.needsUpdate = true;
      });
    }
    this.autoRes = s.autoResolution;
    if (!s.autoResolution && this.dynScale !== 1) { this.dynScale = 1; this.resize(); }
    if (this.resolution !== s.resolution) {
      this.resolution = s.resolution;
      this.resize();
    }
  }

  dispose() {
    this.listeners.abort();
    this.unwatch();
  }

  private ruinsShown = 0;
  /** Explored ruins disappear from the map. */
  setRuinsTaken(taken: number[]) {
    if (taken.length === this.ruinsShown) return;
    this.ruinsShown = taken.length;
    hideRuins(this.scene, taken);
  }

  private oil?: THREE.Object3D;
  /** Oil seeps appear once the player can use them (Industrial age). */
  setOilVisible(v: boolean) {
    if (this.oil) this.oil.visible = v;
  }

  showRally(x: number | null, z = 0, color: string = FX.rally) {
    if (x === null) { this.rally.visible = false; return; }
    this.rally.visible = true;
    this.rally.position.set(x, this.groundY(x, z), z);
    ((this.rally.children[1] as THREE.Mesh).material as THREE.MeshLambertMaterial).color.set(color);
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.pixelRatioLimit) * this.resolution * this.dynScale);
    this.renderer.setSize(w, h, false);
    this.camera.resize(w, h);
  }

  groundY = (x: number, z: number) => sampleHeight(this.map, x, z);

  /**
   * Watch the frame rate over 2-second windows: below ~45 fps, render a little
   * smaller (down to 60% of the chosen resolution); after a calm stretch above
   * ~57 fps, step back up. Players on strong machines never notice it.
   */
  private adapt(dt: number) {
    if (!this.autoRes || document.hidden || dt <= 0 || dt > 0.25) return;
    this.frameAcc += dt;
    this.frameN++;
    if (this.frameAcc < 2) return;
    const fps = this.frameN / this.frameAcc;
    this.frameAcc = 0;
    this.frameN = 0;
    let next = this.dynScale;
    if (fps < 45) { next = Math.max(0.6, this.dynScale - 0.1); this.calmFor = 0; }
    else if (fps > 57) { this.calmFor += 2; if (this.calmFor >= 6) { next = Math.min(1, this.dynScale + 0.05); this.calmFor = 0; } }
    else this.calmFor = 0;
    if (Math.abs(next - this.dynScale) > 1e-3) { this.dynScale = next; this.resize(); }
  }

  private roadRevision = -1;
  private updateRoads() {
    if (this.roadRevision === this.entities.revision) return;
    this.roadRevision = this.entities.revision;
    this.roads.update(this.entities.buildings, this.entities.playerAges);
  }

  render(dt: number, now: number, tickMs: number) {
    this.adapt(dt);
    this.camera.update(dt, this.groundY);
    const seconds = (now - this.clockStart) / 1000;
    this.daylight.update(this.camera.cam, this.camera.target, seconds);
    this.trees.update(this.camera.cam, seconds);
    this.water.update(seconds);
    this.fog.update(dt);
    this.updateRoads();
    this.entities.update(now, tickMs, this.camera.cam);
    this.animals.update(dt, now, tickMs, this.entities.view);
    this.markers.update(dt);
    this.effects.update(dt);
    this.renderer.render(this.scene, this.camera.cam);
  }

  /**
   * The menu film's atmosphere: a painted sky (top to horizon colours) and haze that
   * fades the distance into the horizon colour.
   */
  setCinematicSky(top: string, horizon: string, hazeNear: number, hazeFar: number) {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, top);
    grad.addColorStop(0.62, horizon);
    grad.addColorStop(1, horizon);
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = tex;
    this.scene.fog = new THREE.Fog(horizon, hazeNear, hazeFar);
  }

  /** Render with a scripted camera (the menu intro) instead of the player's RTS camera. */
  renderCinematic(cam: THREE.PerspectiveCamera, focus: THREE.Vector3, dt: number, now: number, tickMs: number,
    light?: { sun: THREE.Vector3; sunColor: THREE.Color; sunIntensity: number; sky: THREE.Color; ground: THREE.Color; ambient: number }) {
    if (light) {
      this.sun.position.copy(focus).add(light.sun);
      this.sun.color.copy(light.sunColor);
      this.sun.intensity = light.sunIntensity;
      this.hemi.color.copy(light.sky);
      this.hemi.groundColor.copy(light.ground);
      this.hemi.intensity = light.ambient;
    } else this.sun.position.set(focus.x - 30, focus.y + 60, focus.z + 22);
    this.sun.target.position.copy(focus);
    const seconds = (now - this.clockStart) / 1000;
    this.daylight.clouds.set(-seconds * .00145, -seconds * .00053, .29);
    this.trees.update(cam, seconds);
    this.water.update(seconds);
    this.fog.update(dt);
    this.updateRoads();
    this.entities.update(now, tickMs, cam, true);
    this.animals.update(dt, now, tickMs, this.entities.view);
    this.effects.update(dt);
    this.renderer.render(this.scene, cam);
  }

  private pointer = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();

  /** Ray-march the heightfield to find the ground point under a screen pixel. */
  pickGround(clientX: number, clientY: number): THREE.Vector3 | null {
    const ndc = this.pointer.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    const ray = this.raycaster;
    ray.setFromCamera(ndc, this.camera.cam);
    const o = ray.ray.origin;
    const d = ray.ray.direction;
    let prev = 0;
    for (let s = 0; s < 400; s += 0.5) {
      const x = o.x + d.x * s;
      const y = o.y + d.y * s;
      const z = o.z + d.z * s;
      if (y <= this.groundY(x, z)) {
        // refine
        let lo = prev, hi = s;
        for (let i = 0; i < 12; i++) {
          const m = (lo + hi) / 2;
          if (o.y + d.y * m <= this.groundY(o.x + d.x * m, o.z + d.z * m)) hi = m; else lo = m;
        }
        return new THREE.Vector3(o.x + d.x * hi, o.y + d.y * hi, o.z + d.z * hi);
      }
      prev = s;
    }
    return null;
  }

  private screenVector = new THREE.Vector3();

  /** Callers scanning the army can reuse the result object for every entity. */
  toScreen(x: number, y: number, z: number, out = { x: 0, y: 0, visible: false }) {
    const v = this.screenVector.set(x, y, z).project(this.camera.cam);
    out.x = (v.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    out.visible = v.z < 1;
    return out;
  }
}

function rallyFlag(): THREE.Group {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.3, 6).translate(0, 0.65, 0), new THREE.MeshLambertMaterial({ color: '#cfc4ad' }));
  const flag = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.03).translate(0.26, 1.12, 0), new THREE.MeshLambertMaterial({ color: FX.rally }));
  g.add(pole, flag);
  return g;
}
