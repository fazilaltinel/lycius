import * as THREE from 'three';

/**
 * Fixed-orientation RTS camera (tilted, north-up), like classic 3D RTS games.
 * Pan: WASD / arrows / screen-edge / middle-drag. Zoom: wheel.
 */
export class RtsCamera {
  readonly cam: THREE.PerspectiveCamera;
  target = new THREE.Vector3();
  private dist = 42;
  private minDist = 12;
  private maxDist = 95;
  private keys = new Set<string>();
  private mouse = { x: -1, y: -1, inside: false };
  private drag: { x: number; y: number } | null = null;
  edgeScroll = true;
  panSpeed = 1;
  /** Set while a menu is open so the camera stays put. */
  paused = false;
  /** Heights (px) of the HUD bars above and below the playable view. */
  viewTop = 34;
  viewBottom = 164;

  constructor(dom: HTMLElement | null, private mapSize: number, signal?: AbortSignal) {
    this.cam = new THREE.PerspectiveCamera(34, 1, 0.5, 600);
    this.target.set(mapSize / 2, 0, mapSize / 2);

    // Cinematic views have their own camera and never accept player input.
    if (!dom) return;
    const options = { signal };
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT') return;
      this.keys.add(e.key.toLowerCase());
    }, options);
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()), options);
    window.addEventListener('blur', () => this.keys.clear(), options);
    // Track the pointer over the whole window (HUD bars included) for edge scrolling.
    window.addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      // The minimap remains interactive when the rest of the bottom bar collapses.
      this.mouse.inside = e.target === dom;
      if (this.drag) {
        const k = this.dist / 700;
        this.target.x -= (e.clientX - this.drag.x) * k;
        this.target.z -= (e.clientY - this.drag.y) * k * 1.3;
        this.drag = { x: e.clientX, y: e.clientY };
      }
    }, options);
    document.addEventListener('mouseleave', () => (this.mouse.inside = false), options);
    dom.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        this.drag = { x: e.clientX, y: e.clientY };
      }
    }, options);
    window.addEventListener('mouseup', (e) => {
      if (e.button === 1) this.drag = null;
    }, options);
    dom.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.dist *= e.deltaY > 0 ? 1.1 : 1 / 1.1;
        this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist));
      },
      { passive: false, signal },
    );
  }

  resize(w: number, h: number) {
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
  }

  lookAt(x: number, z: number) {
    this.target.x = x;
    this.target.z = z;
  }

  update(dt: number, groundY: (x: number, z: number) => number) {
    const speed = this.dist * 1.25 * dt * this.panSpeed;
    let dx = 0;
    let dz = 0;
    const k = this.keys;
    if (k.has('arrowleft')) dx -= 1;
    if (k.has('arrowright')) dx += 1;
    if (k.has('arrowup')) dz -= 1;
    if (k.has('arrowdown')) dz += 1;
    // Edge scrolling only at the borders of the playable view (between the top
    // bar and the bottom HUD); the HUD itself never moves the camera.
    const top = this.viewTop, bottom = window.innerHeight - this.viewBottom;
    const my = this.mouse.y;
    if (this.edgeScroll && this.mouse.inside && !this.drag && !this.paused && my >= top && my <= bottom) {
      const m = 14;
      const ramp = (d: number) => (d <= m ? 0.45 + 0.55 * (1 - Math.max(0, d) / m) : 0);
      dx -= ramp(this.mouse.x);
      dx += ramp(window.innerWidth - 1 - this.mouse.x);
      dz -= ramp(my - top);
      dz += ramp(bottom - my);
    }
    this.target.x += dx * speed;
    this.target.z += dz * speed;
    this.target.x = Math.max(0, Math.min(this.mapSize, this.target.x));
    this.target.z = Math.max(4, Math.min(this.mapSize + 6, this.target.z));

    // Ease the target height so the camera glides over hills.
    const gy = groundY(this.target.x, this.target.z);
    this.target.y += (gy - this.target.y) * Math.min(1, dt * 4);

    // Pitch flattens a little as you zoom in, for a more cinematic close view.
    const t = (this.dist - this.minDist) / (this.maxDist - this.minDist);
    const pitch = THREE.MathUtils.degToRad(46 + t * 14);
    this.cam.position.set(
      this.target.x,
      this.target.y + Math.sin(pitch) * this.dist,
      this.target.z + Math.cos(pitch) * this.dist,
    );
    this.cam.lookAt(this.target);
  }
}
