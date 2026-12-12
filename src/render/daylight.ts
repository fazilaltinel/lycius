import * as THREE from 'three';
import type { Climate } from '../data/terrain';

/** Direct sun, scattered sky light, ground bounce and distant air for each climate. */
export const DAYLIGHT = {
  temperate: { sun: '#ffebc9', power: 3.21, sky: '#c6dfff', ground: '#ae9576', fill: 1.55, air: '#c0ced3', cover: 0.23, elevation: 48 },
  forest: { sun: '#fff0d2', power: 3.06, sky: '#d1e6ff', ground: '#a6a07f', fill: 1.67, air: '#b5cbcb', cover: 0.31, elevation: 45 },
  arid: { sun: '#ffe4b9', power: 3.18, sky: '#d2e2ff', ground: '#d4a87e', fill: 1.48, air: '#e3ceb0', cover: 0.09, elevation: 59 },
  steppe: { sun: '#ffe4ba', power: 3.34, sky: '#c0dbff', ground: '#ba9270', fill: 1.54, air: '#d9cbb4', cover: 0.21, elevation: 41 },
  snow: { sun: '#fff0d9', power: 2.65, sky: '#bfdcff', ground: '#a8bbd2', fill: 1.72, air: '#c9dbed', cover: 0.18, elevation: 38 },
} satisfies Record<Climate, {
  sun: string; power: number; sky: string; ground: string; fill: number;
  air: string; cover: number; elevation: number;
}>;

/** A single shadow map follows the playable view in whole shadow texels to reduce shimmer. */
export class Daylight {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly haze: THREE.Fog;
  readonly clouds = new THREE.Vector3();
  private direction: THREE.Vector3;
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private cover: number;

  constructor(climate: Climate = 'temperate') {
    const light = DAYLIGHT[climate] ?? DAYLIGHT.temperate;
    this.hemi = new THREE.HemisphereLight(light.sky, light.ground, light.fill);
    this.sun = new THREE.DirectionalLight(light.sun, light.power);
    this.haze = new THREE.Fog(light.air);
    this.cover = light.cover;
    this.direction = new THREE.Vector3(-43, light.elevation, 28).normalize().multiplyScalar(99);
    this.right.set(this.direction.z, 0, -this.direction.x).normalize();
    this.up.crossVectors(this.direction, this.right).normalize();
    const shadow = this.sun.shadow;
    this.sun.castShadow = true;
    shadow.mapSize.set(2048, 2048);
    const cam = shadow.camera;
    cam.left = cam.bottom = -45;
    cam.right = cam.top = 45;
    cam.near = 1;
    cam.far = 205;
    cam.updateProjectionMatrix();
    shadow.radius = 1.65;
    shadow.bias = -0.00028;
    shadow.normalBias = 0.025;
  }

  update(camera: THREE.PerspectiveCamera, target: THREE.Vector3, seconds: number) {
    const distance = camera.position.distanceTo(target);
    // Haze starts just short of the focus and stays light at the far edge of the battlefield.
    this.haze.near = distance * 0.82;
    this.haze.far = distance * 2.95 + 5;
    this.clouds.set(-seconds * 0.00145, -seconds * 0.00053, this.sun.castShadow ? this.cover : 0);
    const shadow = this.sun.shadow;
    const radius = Math.max(16, Math.ceil((distance * (0.53 + camera.aspect * 0.26) + 5) / 4) * 4);
    const cam = shadow.camera;
    const texel = 2 * radius / shadow.mapSize.x;
    if (cam.right !== radius) {
      cam.left = cam.bottom = -radius;
      cam.right = cam.top = radius;
      cam.updateProjectionMatrix();
      shadow.normalBias = texel * 0.57;
      shadow.bias = -texel * 0.0045;
    }
    const x = target.dot(this.right), y = target.dot(this.up);
    const focus = this.sun.target.position.copy(target);
    focus.addScaledVector(this.right, Math.round(x / texel) * texel - x);
    focus.addScaledVector(this.up, Math.round(y / texel) * texel - y);
    this.sun.position.copy(focus).add(this.direction);
  }
}
