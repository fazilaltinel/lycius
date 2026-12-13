import * as THREE from 'three';
import type { Climate } from '../data/terrain';
import { detailTile } from './surfaces';
import { climateLook } from './climate';
import type { RenderEnt } from './entities';
import { EntityKind as E, ENTITY_DEFS } from '../data/entities';
import { CAP } from './kit';

/** Dust, wakes, projected shadows, downwash and exhaust share one pool of quads. */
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
        if (wake == 2.) {
          float r = length(vec2(u, t - .5));
          diffuseColor = vec4(.011,.014,.019, vTrail.y * (1. - smoothstep(.01, .49, r)));
        } else if (wake == 3. || wake == 4.) {
          vec2 local = vec2(u,t-.5);
          float r = length(local) + .062 * (noiseSample.b - .5);
          float rush = .5 + .5 * sin(79. * r - 10. * trailTime + noiseSample.g * 4.);
          float ring = smoothstep(.1,.29,r) * (1. - smoothstep(.31,.47,r));
          float wind = (.17 + rush * .45) * ring * noiseSample.g;
          float cloud = smoothstep(.02,.21,r) * (1. - smoothstep(.24,.48,r));
          float gust = cloud * (.06 + .48 * noiseSample.b * noiseSample.g);
          diffuseColor = vec4(wake == 4. ? vec3(.78,.89,.93) : dust, (wake == 4. ? wind : gust) * vTrail.y);
        } else if (wake == 5.) {
          // Distort the exhaust itself without a full-frame refraction pass.
          float flow = sin(38. * t - 25. * trailTime + vTrail.z * 11.);
          float ripple = flow * .017 + .12 * (noiseSample.g - .5);
          float side = abs(abs(u + ripple * (.2 + t)) - .18);
          float haze = (1. - smoothstep(.01,.073 + .11*t,side)) * (1. - t) * (.14 + .26 * noiseSample.r);
          float hot = (1. - smoothstep(.0,.11,t)) * (1. - smoothstep(.01,.063,side));
          diffuseColor = vec4(mix(vec3(.31,.39,.43),vec3(1.,.58,.24),hot), (haze + .4 * hot) * vTrail.y);
        } else if (wake == 6.) {
          float bend = .15 * vTrail.z * t * t;
          float side = abs(abs(u + bend + .028 * (noiseSample.r - .5) * t) - .29);
          float vapour = (1. - smoothstep(.0,.044+.065*t,side)) * (1. - smoothstep(.03,1.,t));
          diffuseColor = vec4(.81,.87,.91, smoothstep(.0,.07,t) * vapour * vTrail.y * (.36 + .56 * noiseSample.b));
        } else {
          float width = .12 + .32 * t;
          float side = abs(u + .073 * (noiseSample.r - .5));
          float fade = smoothstep(.0, .18, t) * (1. - smoothstep(.28, 1., t));
          float foam = 1. - smoothstep(.012, .087, abs(side - width));
          foam = (foam + .33 * (1. - smoothstep(.04, width, side))) * (.25 + noiseSample.g * noiseSample.b * 1.75);
          float powder = (1. - smoothstep(.015, width, side)) * smoothstep(.11, .76, noiseSample.r);
          diffuseColor = vec4(mix(dust, vec3(.76,.93,.96), wake), fade * vTrail.y * mix(strength * powder, .71 * foam, wake));
        }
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
    this.quad(x, y + (wake ? .025 : .077), z, heading, width, length, back, +wake, alpha, id);
  }

  /** Higher craft cast broader, softer contact shadows. Fine trails fade before distant zoom. */
  aircraft(e: RenderEnt, floor: number, water: boolean, distance: number) {
    const x = e.airX!, y = e.airY!, z = e.airZ!, yaw = e.facing!;
    const h = Math.max(0, y - floor), k = e.airScale!;
    const size = 1.32 * k + h * .21;
    this.quad(x,floor+.054,z,yaw,size,size*.81,0,2,.36/(1+h*.49),e.id);
    const fade = 1 - THREE.MathUtils.smoothstep(distance, 36*36, 65*65);
    const power = e.throttle! * fade;
    if (power < .04 || e.landed) return;
    if (ENTITY_DEFS[e.kind].heli) {
      this.quad(x,floor+.065,z,yaw,3.2,3.2,.15,water ? 4 : 3,power,e.id);
    } else if (e.kind === E.JetFighter || e.kind === E.StealthBomber) {
      const jet = e.kind === E.JetFighter;
      const length = (jet ? .94 : .72) * k;
      const exit = (jet ? .71 : .21)*k;
      const height = y + .174*k - exit * Math.sin(e.pitch!);
      this.quad(x,height,z,yaw,(jet ? .78 : 1.3)*k,length,exit+length/2,5,power,e.id,e.bank!);
      if (h > 3.7 && e.orbit! < .4) {
        const trail = (jet ? 3.65 : 2.75) * power;
        this.quad(x,height,z,yaw,jet ? .5 : .84,trail,(jet ? 1.23 : .66)+trail/2,6,power*.52,e.id,e.bank!);
      }
    }
  }

  private quad(x: number, y: number, z: number, heading: number, width: number, length: number,
    back: number, type: number, alpha: number, id: number, bank = 0) {
    if (this.mesh.count >= CAP) return;
    const c = Math.cos(heading), s = Math.sin(heading);
    this.matrix.set(
      c * width, 0, s * length, x + s * back,
      width * Math.sin(bank), 1, 0, y,
      -s * width, 0, c * length, z + c * back,
      0, 0, 0, 1,
    );
    const index = this.mesh.count++;
    this.mesh.setMatrixAt(index, this.matrix);
    this.params.setXYZ(index, type, alpha, type === 6 ? bank * 1.5 : (id * 0.359) % 1);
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
