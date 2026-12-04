import * as THREE from 'three';
import { generateMap } from '../sim/mapgen';
import { buildTerrain, sampleHeight } from './terrain';

/**
 * Live 3D landscape behind the main menu: a generated map, no units,
 * the camera drifting slowly across it.
 */
export class Backdrop {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private cam = new THREE.PerspectiveCamera(32, 1, 0.5, 500);
  private canvas: HTMLCanvasElement;
  private raf = 0;
  private t0 = performance.now();
  private map = generateMap({ seed: 7, size: 'small', type: 'coastal', players: 2 });

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'backdrop';
    document.body.prepend(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene.background = new THREE.Color('#0d1110');
    this.scene.add(new THREE.HemisphereLight('#e4ecff', '#6b5a44', 1.6));
    const sun = new THREE.DirectionalLight('#ffe9cc', 2.4);
    sun.position.set(-40, 70, 30);
    sun.target.position.set(64, 0, 64);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 220 });
    this.scene.add(sun, sun.target);
    this.scene.add(buildTerrain(this.map));
    this.resize();
    window.addEventListener('resize', this.resize);
    const loop = () => {
      this.frame();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  private resize = () => {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.cam.aspect = window.innerWidth / window.innerHeight;
    this.cam.updateProjectionMatrix();
  };

  private frame() {
    const t = (performance.now() - this.t0) / 1000;
    const s = this.map.size;
    // A slow lazy loop over the map, offset to the right so the menu column stays clear.
    const x = s * 0.5 + Math.sin(t * 0.025) * s * 0.25;
    const z = s * 0.5 + Math.cos(t * 0.019) * s * 0.22;
    const gy = sampleHeight(this.map, x, z);
    this.cam.position.set(x - 10, gy + 30, z + 30);
    this.cam.lookAt(x + 6, gy, z);
    this.renderer.render(this.scene, this.cam);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
    this.canvas.remove();
  }
}
