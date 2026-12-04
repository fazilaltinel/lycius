// Copies the Kenney models Lycius uses from the downloaded packs into
// public/models/<pack>/ (with each pack's texture and CC0 license).
//   KENNEY_DIR=/path/to/unzipped/packs node scripts/assets.mjs
// The model list lives in src/render/models.json (shared with the game).
// Each pack folder is expected at $KENNEY_DIR/<pack>/x/ (Kenney's zip layout).
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = JSON.parse(fs.readFileSync(new URL('../src/render/models.json', import.meta.url), 'utf8'));

const src = process.env.KENNEY_DIR;
{
  if (!src) { console.error('Set KENNEY_DIR to the folder holding the unzipped packs.'); process.exit(1); }
  const out = path.resolve('public/models');
  let n = 0, bytes = 0;
  for (const [pack, names] of Object.entries(MANIFEST)) {
    if (pack.startsWith('q/') || pack === 'zsky' || pack === 'pp') continue; // Quaternius models: scripts/quaternius.mjs; Zsky: copied as-is
    const base = path.join(src, pack, 'x', 'Models');
    const fmt = fs.existsSync(path.join(base, 'GLB format')) ? 'GLB format' : 'GLTF format';
    const dir = path.join(out, pack);
    fs.mkdirSync(path.join(dir, 'Textures'), { recursive: true });
    for (const name of names) {
      const f = path.join(base, fmt, `${name}.glb`);
      if (!fs.existsSync(f)) { console.warn(`missing ${pack}/${name}`); continue; }
      fs.copyFileSync(f, path.join(dir, `${name}.glb`));
      bytes += fs.statSync(f).size;
      n++;
    }
    const tex = path.join(base, fmt, 'Textures', 'colormap.png');
    if (fs.existsSync(tex)) { fs.copyFileSync(tex, path.join(dir, 'Textures', 'colormap.png')); bytes += fs.statSync(tex).size; }
    else fs.rmSync(path.join(dir, 'Textures'), { recursive: true, force: true });
    fs.copyFileSync(path.join(src, pack, 'x', 'License.txt'), path.join(dir, 'License.txt'));
  }
  console.log(`copied ${n} models, ${(bytes / 1024 / 1024).toFixed(1)} MB`);
}
