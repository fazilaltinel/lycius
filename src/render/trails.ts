import * as THREE from 'three';
import type { Climate } from '../data/terrain';
import { detailTile } from './surfaces';
import { climateLook } from './climate';
import { CAP } from './kit';

/** Dust, powder and wakes share a single pool of camera-culled, ground-aligned quads. */
export class TravelTrails {
  private mesh: THREE.InstancedMesh;
  private params = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
  private time = { value: 0 };
  private matrix = new THREE.Matrix4();
  private range = { start: 0, count: 0 };

  constructor(parent: THREE.Object3D, climate: Climate) {
    const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    geometry.setAttribute('trail', this.params);
    const look = climateLook(climate);
    const dust = new THREE.Color(look.snowPeaks ? '#f6faff' : look.dry);
    if (!look.snowPeaks) dust.lerp(new THREE.Color('#ffe0b1'), 0.52);
    const strength = climate === 'arid' ? 0.68 : climate === 'forest' ? 0.27 : 0.54;
    const material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, fog: true });
    material.customProgramCacheKey = () => 'travel-trail';
    material.onBeforeCompile = shader => {
      shader.uniforms.trailTime = this.time;
      shader.uniforms.grainMap = { value: detailTile() };
      shader.uniforms.dust = { value: dust };
      shader.uniforms.strength = { value: strength };
      shader.vertexShader = 'attribute vec3 trail; varying vec3 vTrail; varying vec2 vTrack;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', `
          #include <begin_vertex>
          vTrail = trail;
          vTrack = vec2(uv.x - .5, 1. - uv.y);
          if (trail.x < .5) transformed.y += .36 * vTrack.y;
        `);
      shader.fragmentShader = `
        varying vec3 vTrail;
        varying vec2 vTrack;
        uniform sampler2D grainMap;
        uniform float trailTime, strength;
        uniform vec3 dust;
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        float wake = vTrail.x, u = vTrack.x, t = vTrack.y;
        vec3 noiseSample = texture2D(grainMap, vec2(u * .42 + vTrail.z, t * .67 - trailTime * .37)).rgb;
        float width = .12 + .32 * t;
        float side = abs(u + .073 * (noiseSample.r - .5));
        float fade = smoothstep(.0, .18, t) * (1. - smoothstep(.28, 1., t));
        float foam = 1. - smoothstep(.012, .087, abs(side - width));
        foam = (foam + .33 * (1. - smoothstep(.04, width, side))) * (.25 + noiseSample.g * noiseSample.b * 1.75);
        float powder = (1. - smoothstep(.015, width, side)) * smoothstep(.11, .76, noiseSample.r);
        diffuseColor = vec4(mix(dust, vec3(.76,.93,.96), wake), fade * vTrail.y * mix(strength * powder, .71 * foam, wake));
      `);
    };
    this.mesh = new THREE.InstancedMesh(geometry, material, CAP);
    this.mesh.count = 0;
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 1;
    parent.add(this.mesh);
  }

  begin(now: number) {
    this.time.value = now * 0.001;
    this.mesh.count = 0;
  }

  push(x: number, y: number, z: number, heading: number, radius: number, wake: boolean, alpha: number, id: number) {
    if (this.mesh.count >= CAP || alpha < 0.025) return;
    const width = radius * (wake ? 3.1 : 2.65);
    const length = radius * (wake ? 4.7 : 3.8);
    const back = length * 0.5 + radius * (wake ? -0.58 : 0.23);
    const c = Math.cos(heading), s = Math.sin(heading);
    this.matrix.set(
      c * width, 0, s * length, x + s * back,
      0, 1, 0, y + (wake ? 0.025 : 0.077),
      -s * width, 0, c * length, z + c * back,
      0, 0, 0, 1,
    );
    const index = this.mesh.count++;
    this.mesh.setMatrixAt(index, this.matrix);
    this.params.setXYZ(index, +wake, alpha, (id * 0.359) % 1);
  }

  end() {
    this.mesh.visible = this.mesh.count > 0;
    if (!this.mesh.visible) return;
    const matrices = this.mesh.instanceMatrix;
    this.range.count = this.mesh.count * 16;
    if (!matrices.updateRanges.length) matrices.updateRanges.push(this.range);
    matrices.needsUpdate = this.params.needsUpdate = true;
  }
}
