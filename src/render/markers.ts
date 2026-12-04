import * as THREE from 'three';
import { FX } from '../data/palette';

/** Short-lived ground rings that confirm a move order. */
export class MoveMarkers {
  readonly group = new THREE.Group();
  private items: { mesh: THREE.Mesh; t: number }[] = [];
  private geo = new THREE.RingGeometry(0.5, 0.62, 32).rotateX(-Math.PI / 2);

  spawn(x: number, y: number, z: number, color: string = FX.move) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(this.geo, mat);
    mesh.position.set(x, y + 0.06, z);
    mesh.renderOrder = 3;
    this.group.add(mesh);
    this.items.push({ mesh, t: 0 });
  }

  update(dt: number) {
    const dur = 0.55;
    this.items = this.items.filter((it) => {
      it.t += dt;
      const k = it.t / dur;
      if (k >= 1) {
        this.group.remove(it.mesh);
        (it.mesh.material as THREE.Material).dispose();
        return false;
      }
      const s = 1.4 - k * 0.9;
      it.mesh.scale.set(s, 1, s);
      (it.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - k * k;
      return true;
    });
  }
}
