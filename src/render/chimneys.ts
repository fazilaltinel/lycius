import * as THREE from 'three';
import type { FogLayer } from './fog';

const LIMIT = 192;

/** One reusable point cloud for chimney plumes and smoke from damaged buildings. */
export class Chimneys {
  private positions = new THREE.BufferAttribute(new Float32Array(LIMIT * 3), 3);
  private colors = new THREE.BufferAttribute(new Float32Array(LIMIT * 4), 4);
  private cloud: THREE.Points;
  private count = 0;

  constructor(parent: THREE.Object3D, fog: FogLayer) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', this.positions);
    geometry.setAttribute('color', this.colors);
    const mat = new THREE.PointsMaterial({ size: 1.28, transparent: true, depthWrite: false, vertexColors: true });
    mat.customProgramCacheKey = () => 'chimneys';
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.a *= 1. - smoothstep(.035, .49, length(gl_PointCoord - .5));`);
    };
    fog.apply(mat);
    this.cloud = new THREE.Points(geometry, mat);
    this.cloud.frustumCulled = this.cloud.visible = false;
    parent.add(this.cloud);
  }

  plume(x: number, y: number, z: number, seconds: number, burnt: boolean) {
    const c = burnt ? 0.069 : 0.42;
    for (let i = 0; i < 5 && this.count < LIMIT; i++) {
      const u = (seconds * 0.44 + i * 0.2 + Math.abs(x * 7.13)) % 1;
      const drift = u * (0.44 + 0.13 * Math.sin(seconds + z + u * 3));
      this.positions.setXYZ(this.count, x + drift, y + u * 1.23 + 0.07, z + u * 0.14);
      this.colors.setXYZW(this.count++, c, c * 0.96, c * 0.92, (1 - u) * (burnt ? 0.52 : 0.31));
    }
  }

  end() {
    this.cloud.visible = this.count > 0;
    this.cloud.geometry.setDrawRange(0, this.count);
    if (this.count) this.positions.needsUpdate = this.colors.needsUpdate = true;
    this.count = 0;
  }
}
