// Compresses every GLB under public/models with EXT_meshopt_compression (lossless:
// no quantization, so positions stay floats and the game's model code is unchanged).
// Files already compressed are skipped, so it is safe to run again after adding models.
//   node scripts/compress-models.mjs
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const ROOT = 'public/models';
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '_raw') walk(p); } else if (e.name.endsWith('.glb')) files.push(p);
  }
})(ROOT);

let before = 0, after = 0, done = 0;
for (const f of files) {
  const size = fs.statSync(f).size;
  before += size;
  const doc = await io.read(f);
  if (doc.getRoot().listExtensionsUsed().some((x) => x.extensionName === 'EXT_meshopt_compression')) { after += size; continue; }
  await doc.transform(reorder({ encoder: MeshoptEncoder }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  await io.write(f, doc);
  after += fs.statSync(f).size;
  done++;
}
console.log(`${done} of ${files.length} compressed: ${(before / 1048576).toFixed(1)} MB → ${(after / 1048576).toFixed(1)} MB`);
