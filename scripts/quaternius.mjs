// Prepares Quaternius CC0 models for the game: simplifies meshes, drops
// normal maps, shrinks textures to WebP and writes one GLB per model to
// public/models/q/<pack>/.
//   QUAT_DIR=/path/to/unzipped/packs node scripts/quaternius.mjs
// Expected layout under QUAT_DIR:
//   nature/glTF/*.gltf   Stylized Nature MegaKit (itch.io)
//   rts/*.glb            Ultimate Fantasy RTS (Poly Pizza bundle, its file names)
//   animals/*.glb        Ultimate Animated Animals (Poly Pizza bundle)
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const src = process.env.QUAT_DIR;
if (!src) { console.error('Set QUAT_DIR to the folder holding the unzipped packs.'); process.exit(1); }

/** pack → [source folder, models, simplify ratio, texture size] */
const JOBS = {
  nature: ['nature/glTF', [
    'CommonTree_1', 'CommonTree_2', 'CommonTree_3', 'CommonTree_4', 'CommonTree_5',
    'Pine_1', 'Pine_2', 'Pine_3', 'Pine_4', 'Pine_5',
    'TwistedTree_1', 'TwistedTree_2', 'DeadTree_1', 'DeadTree_2',
    'Rock_Medium_1', 'Rock_Medium_2', 'Rock_Medium_3',
    'Bush_Common', 'Bush_Common_Flowers', 'Fern_1', 'Plant_1', 'Plant_7',
  ], 0.22, 256],
};

/** Ready-made GLBs copied under a game name: [pack, source folder, { gameName: sourceName }]. */
const COPIES = [
  ['rts', 'rts', {
    city0: 'Wooden Fortress', city1: 'Castle Fortress',
    barracks0: 'Barracks-puD1kbV4kf', barracks1: 'Barracks-dvlksXgxWc',
    stable0: 'Archery Training Grounds', stable1: 'Archery Building',
    library0: 'Wodden Temple', library1: 'Temple-v36uJiErXS',
    market0: 'Market Stalls', market1: 'Market Stalls-OLd8vu6lPL',
    siege0: 'Storage shed', siege1: 'Storage House',
    farm0: 'Farm Dirt', farm1: 'Farm-91wMLb9kKo',
    camp0: 'Shack', camp1: 'Shack-HuzLJcbUd2', logs: 'Logs', mine: 'Mine',
    hut: 'Hut', huts: 'Huts', house1a: 'House-RSwoYSLblu', house1b: 'House-nihGGju7DW', houses1: 'Houses-vCoDG5hFyI',
    tower0: 'Watch Tower', tower1: 'Stone Tower',
  }],
  ['animals', 'animals', { Deer: 'Deer', Stag: 'Stag', Bull: 'Bull', Horse: 'Horse', Alpaca: 'Alpaca' }],
];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
let total = 0, n = 0;
for (const [pack, [dir, names, ratio, size]] of Object.entries(JOBS)) {
  const out = path.resolve('public/models/q', pack);
  fs.mkdirSync(out, { recursive: true });
  for (const name of names) {
    const file = path.join(src, dir, `${name}.gltf`);
    if (!fs.existsSync(file)) { console.warn(`missing ${pack}/${name}`); continue; }
    const doc = await io.read(file);
    for (const m of doc.getRoot().listMaterials()) {
      m.setNormalTexture(null);
      m.setMetallicRoughnessTexture(null);
      m.setOcclusionTexture(null);
      m.setMetallicFactor(0);
    }
    await doc.transform(
      dedup(),
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.06, lockBorder: false }),
      prune(),
      textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 80 }),
    );
    const dest = path.join(out, `${name}.glb`);
    await io.write(dest, doc);
    total += fs.statSync(dest).size;
    n++;
  }
  const lic = path.join(src, dir, '..', 'License.txt');
  if (fs.existsSync(lic)) fs.copyFileSync(lic, path.join(out, 'License.txt'));
}
for (const [pack, dir, names] of COPIES) {
  const out = path.resolve('public/models/q', pack);
  fs.mkdirSync(out, { recursive: true });
  for (const [name, source] of Object.entries(names)) {
    const file = path.join(src, dir, `${source}.glb`);
    if (!fs.existsSync(file)) { console.warn(`missing ${dir}/${source}`); continue; }
    const doc = await io.read(file);
    // The animal files carry every clip twice ("Walk" and "AnimalArmature|Walk").
    // Keep only the clips the game plays.
    const KEEP = ['Idle', 'Eating', 'Walk', 'Gallop', 'Death'];
    for (const a of doc.getRoot().listAnimations()) if (a.getName().includes('|') || !KEEP.includes(a.getName())) a.dispose();
    await doc.transform(dedup(), prune());
    const dest = path.join(out, `${name}.glb`);
    await io.write(dest, doc);
    total += fs.statSync(dest).size;
    n++;
  }
}
console.log(`wrote ${n} models, ${(total / 1024 / 1024).toFixed(1)} MB`);
