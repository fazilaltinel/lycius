import { EntityKind as E } from '../data/entities';
import { BRAND } from '../data/palette';
import { Halls, COPPER, IRON, OAK, SHADE } from './halls';
import { BOARD, GLASS, STONE, TEAM, TILE } from './masonry';

const marble = '#ede1ca', gold = BRAND.bronze, red = '#9e392b';

function steps(m: Halls, w: number, d: number, count: number) {
  for (let i = 0; i < count; i++) m.box(0, 0, i * 0.088, w - i * 0.18, d - i * 0.18, 0.088, marble, STONE);
}

function pyramids(m: Halls) {
  for (const [x, z, w] of [[-0.43, -0.43, 2.86], [1.26, 1.19, 1.26], [1.48, -0.14, 0.76]]) {
    for (let i = 0; i < 12; i++) {
      const a = w * (1 - i / 12);
      const b = Math.max(0, a - w / 12);
      m.slope(x, z, 0.09 + i * w / 16, a, a, w / 16, b * 1.009, b * 1.009, i === 11 ? gold : i % 3 ? '#d8b477' : '#e8c990', STONE);
    }
  }
  for (const x of [-1.48, 0.5]) {
    m.slope(x, 1.43, 0.09, 0.24, 0.24, 0.88, 0.14, 0.14, '#b58452', STONE);
    m.slope(x, 1.43, 0.97, 0.14, 0.14, 0.17, 0, 0, gold, 0);
  }
  m.door(-0.43, 1, 0.088, 0.34, 0.28);
}

function statue(m: Halls, liberty: boolean) {
  const metal = liberty ? COPPER : '#a8753e', dark = liberty ? '#37695d' : '#735132';
  if (liberty) {
    steps(m, 3.07, 2.89, 3);
    for (const s of [-1, 1]) m.box(1.41 * s, 0, 0.12, 0.26, 2.53, 0.24, '#557043');
  } else {
    m.round(0, 0, 0.088, 1.65, 0.12, COPPER, 1.62, 14);
    m.round(0, 0, 0.208, 1.19, 0.076, marble, 1.12, 12, STONE);
    for (const s of [-1, 1]) {
      m.round(s * 1.47, -1.07, 0.088, 0.216, 1.02, marble, 0.14, 9, STONE);
      m.round(s * 1.47, -1.07, 1.108, 0.24, 0.13, gold);
      m.round(s * 1.47, -1.07, 1.238, 0.18, 0.38, '#e5993a', 0);
    }
  }
  m.slope(0, 0, 0.248, 1.59, 1.52, 0.74, 1.15, 1.1, '#b2a28d', STONE);
  m.box(0, 0, 0.99, 1.39, 1.34, 0.13, marble, STONE);
  m.box(0, 0.7, 0.45, 0.53, 0.04, 0.37, gold, BOARD);
  // Fluted robes and a stepped plinth keep the figure readable at strategic zoom.
  for (const s of [-1, 1]) {
    m.round(s * 0.17, 0, 1.12, 0.136, 0.92, metal, 0.15);
    m.box(s * 0.17, 0.08, 1.12, 0.21, 0.37, 0.09, dark);
  }
  const hem = liberty ? 1.16 : 1.77;
  m.round(0, 0, hem, 0.435, 0.52 + 1.77 - hem, metal, 0.265, 14);
  for (let i = 0; i < 11; i++) {
    const a = i * 2 * Math.PI / 11;
    m.round(0.33 * Math.cos(a), 0.33 * Math.sin(a), hem, 0.097, 2.16 - hem, metal, 0, 5);
  }
  m.round(0, 0, 2.27, 0.28, 0.53, metal, 0.39, 9);
  m.round(0, 0, 2.3, 0.31, 0.074, gold);
  m.round(0, 0, 2.8, 0.37, 0.16, metal, 0.12);
  m.round(0, 0, 2.96, 0.15, 0.26, metal, 0.212);
  m.round(0, 0, 3.18, 0.21, 0.13, dark, 0.11);
  m.round(-0.37, 0.1, 2.12, 0.15, 0.68, metal, 0.11);
  m.box(-0.35, 0.24, 2.15, 0.32, 0.12, 0.48, dark, BOARD);
  m.round(0.38, 0, 2.63, 0.15, 0.83, metal, 0.078);
  m.round(0.38, 0, 3.45, 0.08, 0.21, dark, 0.16);
  m.round(0.38, 0, 3.66, 0.126, 0.34, '#e0a240', 0);
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * 2 * i / 7;
    m.round(0.2 * Math.cos(a), 0.2 * Math.sin(a), 3.2, 0.05, liberty ? 0.23 : 0.087, gold, 0, 5);
  }
}

function greatWall(m: Halls) {
  for (let i = 0; i < 7; i++) {
    const x = (i - 3) * 0.46, z = 0.52 * Math.cos(i * 0.76), y = 0.78 + 0.15 * Math.cos(i);
    m.slope(x, z, 0.08, 0.62, 1.05, y, 0.53, 0.82, m.p.wall, STONE);
    for (const s of [-1, 1]) {
      m.box(x, z + s * 0.37, y + 0.08, 0.53, 0.09, 0.17, m.p.trim, STONE);
      for (const dx of [-0.12, 0.12]) m.box(x + dx, z + s * 0.37, y + 0.25, 0.13, 0.09, 0.13, m.p.wall);
    }
  }
  for (const x of [-1.47, 0, 1.47]) {
    const z = 0.52 * Math.cos((x / 0.46 + 3) * 0.76);
    m.hall(x, z, 0.088, 0.86, 0.91, x === 0 ? 1.91 : 1.56);
  }
}

function palace(m: Halls, oriental: boolean) {
  if (oriental) {
    steps(m, 3.85, 3.7, 4);
    for (let i = 0; i < 3; i++) {
      const w = 2.72 - i * 0.55, y = 0.352 + i * 0.84;
      m.block(0, -0.23, y, w, w * 0.74, 0.58, red);
      for (let j = 0; j <= 6; j++) m.box(w * (j / 6 - 0.5), w * 0.37 - 0.19, y, 0.066, 0.088, 0.58, gold);
      m.slope(0, -0.23, y + 0.58, w + 0.57, w * 0.74 + 0.61, 0.34, w * 0.76, 0.24, '#b97728', TILE);
      m.box(0, -0.23, y + 0.9, w * 0.84, 0.11, 0.085, gold);
    }
  } else {
    m.hall(0, -1.06, 0.088, 3.51, 1.16, 1.31);
    m.block(0, -0.72, 0.088, 1.47, 1.39, 1.83, marble);
    m.porch(0, 0.32, 0.088, 1.37, 1.35, 4);
    m.dome(0, -0.72, 1.918, 0.72);
    for (const s of [-1, 1]) {
      m.hall(s * 1.38, 0.21, 0.088, 0.86, 1.45, 1.25, m.p.secondary);
      m.box(s * 0.68, 1.08, 0.088, 0.25, 1.23, 0.21, '#56723f');
    }
    m.round(0, 1.24, 0.088, 0.42, 0.19, marble);
    m.round(0, 1.24, 0.278, 0.34, 0.014, COPPER);
  }
}

function spacePort(m: Halls) {
  m.hall(-0.98, 1.04, 0.088, 1.42, 0.93, 0.71);
  for (const x of [-1.14, -0.63]) for (const z of [-0.97, -0.34]) m.box(x, z, 0.088, 0.089, 0.1, 3.51, red);
  for (let i = 0; i <= 7; i++) m.box(-0.87, -0.65, 0.37 + i * 0.45, 0.79, 0.91, 0.091, i % 2 ? marble : IRON);
  m.round(0.34, -0.59, 0.09, 0.94, 0.27, IRON, 0.85, 12);
  m.round(0.34, -0.59, 0.36, 0.39, 2.91, marble, 0.36, 14);
  m.round(0.34, -0.59, 3.27, 0.36, 0.72, marble, 0, 14);
  m.round(0.34, -0.59, 2.54, 0.384, 0.2, TEAM);
  for (const x of [-0.18, 0.86]) {
    m.round(x, -0.59, 0.36, 0.16, 1.71, marble);
    m.round(x, -0.59, 2.07, 0.16, 0.33, gold, 0);
  }
  m.round(1.13, 1.02, 0.088, 0.5, 0.41, '#9ba5a7', 0.5, 12, BOARD);
  m.dome(1.13, 1.02, 0.498, 0.5);
}

/** Wonders retain the materials of the age in which they first become available. */
export function landmark(m: Halls, kind: E) {
  m.box(0, 0, -0.035, 3.91, 3.91, 0.122, '#a69a82', STONE);
  switch (kind) {
    case E.Pyramids: pyramids(m); break;
    case E.Colossus: statue(m, false); break;
    case E.LibertyStatue: statue(m, true); break;
    case E.GreatWall: greatWall(m); break;
    case E.GreatLibrary:
      steps(m, 3.85, 3.65, 4);
      m.block(0, -0.48, 0.352, 2.81, 1.89, 1.51);
      m.door(0, 0.48, 0.352, 0.56, 0.98);
      m.porch(0, 0.87, 0.352, 2.97, 1.38, 8);
      m.dome(0, -0.48, 1.862, 1.03);
      break;
    case E.ForbiddenCity: palace(m, true); break;
    case E.RoyalPalace: palace(m, false); break;
    case E.SpaceProgram: spacePort(m); break;
  }
  for (const s of [-1, 1]) m.cypress(s * 1.74, 1.64, 0.91);
  m.flag(-1.5, 1.77, 0.088, 1.4);
}

/** A shared work site shows an exposed floor, successive scaffold lifts and stacks of timber. */
export function site(m: Halls, width: number, lifts: number) {
  const r = width / 2 - 0.19;
  m.box(0, 0, -0.04, width - 0.08, width - 0.08, 0.14, '#8e7350', STONE);
  for (const s of [-1, 1]) {
    for (const x of [-r, 0, r]) m.box(x, s * r, 0.1, 0.067, 0.06, lifts * 0.45 + 0.21, OAK);
    for (let i = 1; i <= lifts; i++) {
      m.box(0, s * r, i * 0.45, 2 * r + 0.12, 0.24, 0.058, OAK, BOARD);
      m.box(s * r, 0, i * 0.45, 0.2, 2 * r - 0.21, 0.059, OAK, BOARD);
    }
    m.box(s * r * 0.71, 0, 0.1, 0.15, r * 1.62, lifts * 0.27, '#ab9980', STONE);
  }
  for (let i = 0; i < 3; i++) m.box(0, i * 0.16, 0.1, r * 1.1, 0.14, 0.2, SHADE, BOARD);
  m.flag(-r, r, lifts * 0.45 + 0.25);
}

/** Service courts for the industrial and late-game facilities. */
export function serviceYard(m: Halls, width: number) {
  const r = width / 2 - 0.085;
  m.box(0, 0, -0.041, width - 0.045, width - 0.045, 0.087, '#817c70', STONE);
  for (const s of [-1, 1]) {
    for (let i = -2; i <= 2; i++) m.box(s * r, i * r * 0.49, 0.046, 0.046, 0.044, 0.31, IRON);
    for (const y of [0.17, 0.31]) m.box(s * r, 0, y, 0.036, 2 * r, 0.022, IRON);
    m.box(s * r * 0.74, r, 0.046, r * 0.56, 0.09, 0.154, marble);
    m.box(s * r * 0.74, r, 0.2, r * 0.56, 0.1, 0.035, gold);
  }
  m.box(0.62 * r, -0.69 * r, 0.046, 0.53, 0.38, 0.43, '#989486', BOARD);
  m.box(0.62 * r, -0.69 * r, 0.34, 0.54, 0.39, 0.086, '#476373', GLASS);
  m.box(0.62 * r, -0.69 * r, 0.48, 0.6, 0.43, 0.057, TEAM);
}
