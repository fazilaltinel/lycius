// Convert the three CC0 Quaternius FBX rigs with the same four-weight skinning
// that Three uses in game. Run node scripts/compress-models.mjs afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { Float32BufferAttribute, MeshStandardMaterial } from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// The binary exporter reads a Blob through the browser FileReader interface.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

for (const name of ['Pig', 'Sheep', 'Zebra']) {
  const base = 'public/models/q/animals/' + name;
  const bytes = readFileSync(base + '.fbx');
  const root = new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    if (g.index || !g.groups.length) throw new Error('Expected unindexed colour groups for ' + name);
    // Bake the coat into vertex colours so all stripes share one draw call.
    const colors = new Float32Array(g.attributes.position.count * 3);
    for (const group of g.groups) {
      const c = mesh.material[group.materialIndex].color.clone();
      if (name === 'Pig') c.set(c.getHSL({}).l > .45 ? '#6b5747' : '#3a2e25');
      for (let i = group.start; i < group.start + group.count; i++) c.toArray(colors, i * 3);
    }
    g.setAttribute('color', new Float32BufferAttribute(colors, 3));
    g.clearGroups();
    mesh.material = new MeshStandardMaterial({ vertexColors: true });
  });
  const glb = await new GLTFExporter().parseAsync(root, { binary: true, animations: root.animations });
  writeFileSync(base + '.glb', new Uint8Array(glb));
}
