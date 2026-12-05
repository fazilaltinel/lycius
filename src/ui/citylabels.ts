import * as THREE from 'three';
import { EntityKind } from '../data/entities';
import { colorOf } from '../data/players';
import { RenderEnt } from '../render/entities';
import { flagSvg } from './flags';

/**
 * City names over the map, as in Rise of Nations: a small obsidian plate under
 * each city you can see, with the owner's flag, the name in the display face
 * and a stripe of the owner's colour. Capitals get a bronze mark.
 */
export class CityLabels {
  private root: HTMLElement;
  private els = new Map<number, HTMLElement>();
  private keys = new Map<number, string>();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private right = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'city-labels';
    parent.prepend(this.root);
  }

  update(
    cam: THREE.Camera, ents: Iterable<RenderEnt>, groundY: (x: number, z: number) => number,
    info: (id: number) => { name: string; capital: boolean; nation: string } | undefined, localPlayer: number,
  ) {
    const w = window.innerWidth, h = window.innerHeight;
    const shown = new Set<number>();
    this.right.setFromMatrixColumn(cam.matrixWorld, 0);
    for (const e of ents) {
      if (e.kind !== EntityKind.City || !e.seen) continue;
      const c = info(e.id);
      if (!c) continue;
      // Just in front of the city, at ground level, so it reads under the keep.
      this.v.set(e.rx, groundY(e.rx, e.rz) + 0.2, e.rz + 2.3);
      // Screen pixels per world tile here: labels shrink as the camera pulls back.
      this.v2.copy(this.v).add(this.right).project(cam);
      this.v.project(cam);
      const pxPerTile = Math.abs(this.v2.x - this.v.x) * w / 2;
      const scale = Math.max(0.7, Math.min(1, pxPerTile / 60));
      if (this.v.z > 1 || this.v.x < -1.1 || this.v.x > 1.1 || this.v.y < -1.1 || this.v.y > 1.1) continue;
      let el = this.els.get(e.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'city-label';
        this.root.appendChild(el);
        this.els.set(e.id, el);
      }
      const key = `${c.name}|${e.owner}|${c.capital}|${e.build >= 1000}`;
      if (this.keys.get(e.id) !== key) {
        this.keys.set(e.id, key);
        el.classList.toggle('own', e.owner === localPlayer);
        el.classList.toggle('capital', c.capital);
        el.classList.toggle('building', e.build < 1000);
        el.style.setProperty('--tint', colorOf(e.owner).tint);
        el.innerHTML = `<span class="cl-flag">${flagSvg(c.nation)}</span><span class="cl-name">${c.name}</span>`;
      }
      el.style.transform = `translate(${((this.v.x + 1) / 2) * w}px, ${((1 - this.v.y) / 2) * h}px) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      el.style.opacity = scale < 0.8 ? String(0.8 + (scale - 0.7) * 2) : '';
      shown.add(e.id);
    }
    for (const [id, el] of this.els) {
      if (shown.has(id)) continue;
      el.remove();
      this.els.delete(id);
      this.keys.delete(id);
    }
  }

  dispose() {
    this.root.remove();
  }
}
