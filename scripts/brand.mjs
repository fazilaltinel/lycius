// Generates the Lycius logo set into public/brand/.
// The mark is built from geometry, and text is converted to outlines,
// so the SVGs render the same everywhere without fonts installed.
// Run: node scripts/brand.mjs
import fs from 'node:fs';
import path from 'node:path';
import opentype from 'opentype.js';

const OUT = path.resolve('public/brand');
const C = { bronze: '#C8A36A', limestone: '#E4D3B2', teal: '#246A68', obsidian: '#141917' };

const load = (p) => {
  const buf = fs.readFileSync(path.resolve('node_modules', p));
  return opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
};
const serif = load('@fontsource/cinzel/files/cinzel-latin-700-normal.woff');
const sans = load('@fontsource/inter/files/inter-latin-500-normal.woff');

// ---------------------------------------------------------------- mark
// Three crescent blades around a hub, swirling clockwise. Local blade points "up".
const R = 36; // hub radius
const HOLE = 13;
const f = (n) => Math.round(n * 100) / 100;
const rot = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

// Blade outline (local, pointing up, tip sweeping clockwise). Shared by the
// path builder and the bounds measurement below.
const BLADE = {
  base1: [-31, -9], // on the hub, leading side
  outer: [[-40, -64], [4, -104], [74, -110]], // convex sweep to the tip
  inner: [[38, -92], [20, -66], [25, -17]], // concave return to the hub
};

function blade(a) {
  const P = ([x, y]) => rot([x, y], a).map(f).join(' ');
  return [
    `M${P(BLADE.base1)}`,
    `C${BLADE.outer.map(P).join(' ')}`,
    `C${BLADE.inner.map(P).join(' ')}`,
    'Z', // closes with a chord inside the hub, clear of the hole
  ].join('');
}

const circle = (cx, cy, r, ccw = false) =>
  `M${f(cx + r)} ${f(cy)}A${r} ${r} 0 1 ${ccw ? 0 : 1} ${f(cx - r)} ${f(cy)}A${r} ${r} 0 1 ${ccw ? 0 : 1} ${f(cx + r)} ${f(cy)}Z`;

/** Mark path centered at (0,0), roughly 200 units across. Hole is cut by opposite winding. */
function markPath(holeR = HOLE) {
  const angles = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
  // The blade's outline is drawn clockwise; the hub too; the hole counter-clockwise.
  return angles.map(blade).join('') + circle(0, 0, R) + circle(0, 0, holeR, true);
}

// Measure the mark's bounds numerically so lockups align on real ink.
function markBounds() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const bez = (p0, p1, p2, p3, t) => {
    const u = 1 - t;
    return [0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]);
  };
  for (const a of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
    const P = (p) => rot(p, a);
    const segs = [[P(BLADE.base1), ...BLADE.outer.map(P)], [P(BLADE.outer[2]), ...BLADE.inner.map(P)]];
    for (const s of segs) for (let t = 0; t <= 1; t += 0.01) {
      const [x, y] = bez(...s, t);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}
const MB = markBounds();

// ---------------------------------------------------------------- text
function textPath(font, text, size, tracking, x, y, anchor = 'start') {
  // Lay out glyph by glyph to apply tracking (letter-spacing in em).
  const scale = size / font.unitsPerEm;
  const glyphs = [...text].map((ch) => font.charToGlyph(ch));
  let width = 0;
  const adv = glyphs.map((g, i) => {
    const kern = i < glyphs.length - 1 ? font.getKerningValue(g, glyphs[i + 1]) : 0;
    const a = (g.advanceWidth + kern) * scale + (i < glyphs.length - 1 ? tracking * size : 0);
    width += a;
    return a;
  });
  let cx = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  let d = '';
  glyphs.forEach((g, i) => {
    d += g.getPath(cx, y, size).toPathData(2);
    cx += adv[i];
  });
  return { d, width };
}

// ---------------------------------------------------------------- files
const svg = (w, h, body, bg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f(w)} ${f(h)}" width="${f(w)}" height="${f(h)}">` +
  (bg ? `<rect width="100%" height="100%" fill="${bg}"/>` : '') +
  body +
  `</svg>\n`;

const markAt = (cx, cy, size, fill, holeR) => {
  const s = size / Math.max(MB.w, MB.h);
  const ox = cx - (MB.minX + MB.w / 2) * s;
  const oy = cy - (MB.minY + MB.h / 2) * s;
  return `<path transform="translate(${f(ox)} ${f(oy)}) scale(${f(s * 1000) / 1000})" fill="${fill}" fill-rule="nonzero" d="${markPath(holeR)}"/>`;
};

const files = {};

// 1. Primary stacked lockup: mark, wordmark, tagline.
function stacked(bg, markFill, wordFill, tagFill) {
  const W = 640, H = 460;
  const word = textPath(serif, 'LYCIUS', 92, 0.12, W / 2, 360, 'middle');
  const tag = textPath(sans, 'BUILD · COMMAND · CONQUER', 19, 0.42, W / 2, 425, 'middle');
  return svg(W, H,
    markAt(W / 2, 140, 230, markFill) +
    `<path fill="${wordFill}" d="${word.d}"/>` +
    `<path fill="${tagFill}" d="${tag.d}"/>`, bg);
}
files['lycius-logo.svg'] = stacked(C.obsidian, C.bronze, C.limestone, C.bronze);
files['lycius-logo-transparent.svg'] = stacked(null, C.bronze, C.limestone, C.bronze);
files['lycius-logo-light.svg'] = stacked(C.limestone, C.bronze, C.obsidian, C.teal);

// 2. Horizontal lockup for headers and the menu bar.
function horizontal(bg, markFill, wordFill) {
  const H = 120;
  const word = textPath(serif, 'LYCIUS', 64, 0.1, 132, 83);
  const W = 132 + word.width + 24;
  return svg(W, H, markAt(60, H / 2, 96, markFill) + `<path fill="${wordFill}" d="${word.d}"/>`, bg);
}
files['lycius-horizontal.svg'] = horizontal(null, C.bronze, C.limestone);
files['lycius-horizontal-dark.svg'] = horizontal(null, C.bronze, C.obsidian);

// 3. Mark only, in each brand color.
const markOnly = (fill, bg) => svg(240, 240, markAt(120, 120, 210, fill), bg);
files['lycius-mark.svg'] = markOnly(C.bronze);
files['lycius-mark-limestone.svg'] = markOnly(C.limestone);
files['lycius-mark-obsidian.svg'] = markOnly(C.obsidian);
files['lycius-mark-teal.svg'] = markOnly(C.teal);

// 4. App icon and favicon: mark on an obsidian tile. Bigger hole so it survives 16px.
files['lycius-app-icon.svg'] = svg(512, 512, `<rect width="512" height="512" rx="96" fill="${C.obsidian}"/>` + markAt(256, 256, 360, C.bronze));
files['lycius-favicon.svg'] = svg(64, 64, `<rect width="64" height="64" rx="12" fill="${C.obsidian}"/>` + markAt(32, 32, 52, C.bronze, 12));
// Teal variant for alternate contexts (e.g. multiplayer / premium).
files['lycius-app-icon-teal.svg'] = svg(512, 512, `<rect width="512" height="512" rx="96" fill="${C.teal}"/>` + markAt(256, 256, 360, C.limestone));

// 5. Wordmark only (for the in-game top bar).
{
  const word = textPath(serif, 'LYCIUS', 40, 0.14, 0, 34);
  files['lycius-wordmark.svg'] = svg(word.width + 2, 44, `<path fill="${C.limestone}" d="${word.d}"/>`);
}

// 6. Social card 1200×630.
{
  const W = 1200, H = 630;
  const word = textPath(serif, 'LYCIUS', 120, 0.12, W / 2, 470, 'middle');
  const tag = textPath(sans, 'BUILD · COMMAND · CONQUER', 24, 0.42, W / 2, 545, 'middle');
  const io = textPath(sans, 'lycius.io', 22, 0.08, W - 48, H - 40, 'end');
  files['lycius-social.svg'] = svg(W, H,
    `<rect width="${W}" height="${H}" fill="${C.obsidian}"/>` +
    `<rect x="0" y="${H - 6}" width="${W}" height="6" fill="${C.teal}"/>` +
    markAt(W / 2, 210, 290, C.bronze) +
    `<path fill="${C.limestone}" d="${word.d}"/>` +
    `<path fill="${C.bronze}" d="${tag.d}"/>` +
    `<path fill="${C.bronze}" fill-opacity="0.7" d="${io.d}"/>`);
}

for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(OUT, name), content);
console.log(`wrote ${Object.keys(files).length} files to ${OUT}`);
