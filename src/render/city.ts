import { BRAND } from '../data/palette';
import { COPPER, Halls, IRON, OAK, SHADE } from './halls';
import { BOARD, GLASS, STONE, TEAM, TILE } from './masonry';

function terrace(m: Halls) {
  m.slope(0, -0.66, 0.04, 3.5, 2.22, 0.38, 3.18, 2, m.p.secondary, STONE);
  m.hall(0, -0.75, 0.42, 2, 1.36, 0.82);
  m.hall(-0.22, -0.86, 1.3, 1.08, 0.8, 0.56, m.p.secondary);
  m.porch(0, 0.25, 0.42, 1.66, 0.59, 4);
  m.door(0, -0.058, 0.42, 0.45, 0.57);
  m.flag(-0.41, -0.87, 1.94, 1.2);
  for (const s of [-1, 1]) {
    m.hall(s * 1.34, -0.67, 0.42, 0.56, 1.67, s === 1 ? 0.54 : 0.75);
    m.box(s * 0.77, 0.73, 0.045, 0.13, 0.95, 0.45, m.p.wall, STONE);
    m.box(s * 0.77, 0.72, 0.5, 0.16, 0.98, 0.045, m.p.trim);
  }
  for (let i = 0; i < 6; i++) m.box(0, 1.11 - i * 0.14, 0.04, 1.43, 0.14, (i + 1) * 0.064, m.p.trim);
}

function acropolis(m: Halls) {
  for (let i = 0; i < 4; i++) m.box(0, -0.42, 0.04 + i * 0.086, 2.83 - i * 0.14, 2.42 - i * 0.14, 0.086, m.p.wall, STONE);
  m.block(0, -0.73, 0.384, 1.58, 1.19, 1.05, m.p.secondary);
  m.door(0, -0.121, 0.384, 0.42, 0.81);
  m.porch(0, 0.4, 0.384, 2.25, 1.03, 6);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) m.round(s * 1.035, -i * 0.4, 0.384, 0.077, 1.08, m.p.wall, 0.062);
    m.box(s * 0.834, 0.51, 0.83, 0.22, 0.023, 0.526, TEAM);
    m.box(s * 0.834, 0.528, 0.91, 0.22, 0.015, 0.032, BRAND.bronze);
  }
  m.box(0, -0.43, 1.43, 2.39, 2.02, 0.121, m.p.trim);
  m.slope(0, -0.43, 1.551, 2.59, 2.18, 0.57, 0, 2.18, m.p.wall, STONE, m.p.roof, TILE);
  m.face([[-1.05,1.59,0.667],[1.05,1.59,0.667],[0,2.04,0.667]], '#a4724c');
  m.face([[-0.79,1.62,0.673],[0.79,1.62,0.673],[0,1.96,0.673]], m.p.secondary);
  m.box(0, -0.43, 2.09, 0.09, 2.24, 0.08, m.p.roof);
  for (const s of [-1, 1]) m.box(s * 1.26, -0.43, 1.544, 0.064, 2.22, 0.065, m.p.roof);
  m.flag(-0.64, 1.22, 0.04, 1.31);
}

function citadel(m: Halls) {
  m.hall(0, -0.68, 0.04, 1.51, 1.49, 1.64);
  m.door(0, 0.085, 0.04, 0.48, 0.74);
  m.flag(-0.23, -0.69, 2.45, 1.05);
  for (const s of [-1, 1]) {
    for (const z of [-1.21, -0.09]) {
      const h = z < -1 ? 1.97 : 1.45;
      m.round(s * 0.83, z, 0, 0.34, h, m.p.wall, 0.3, 9, STONE);
      m.round(s * 0.83, z, h, 0.365, 0.14, m.p.trim, 0.39, 9);
      m.round(s * 0.83, z, h + 0.14, 0.42, 0.8, m.p.roof, 0, 9);
      m.box(s * 0.83, z + 0.304, h - 0.41, 0.16, 0.025, 0.47, TEAM);
    }
    m.box(s * 1.21, 1.75, 0.04, 1.34, 0.23, 0.37, m.p.wall, STONE);
    m.box(s * 1.86, 0.36, 0.04, 0.21, 2.96, 0.37, m.p.wall, STONE);
    for (let i = 0; i < 5; i++) m.box(s * (0.76 + i * 0.26), 1.75, 0.41, 0.14, 0.24, 0.14, m.p.trim);
    m.hall(s * 0.51, 1.65, 0.04, 0.37, 0.52, 0.69, m.p.wall);
  }
  m.box(0, 1.69, 0.54, 0.69, 0.37, 0.14, OAK, BOARD);
}

function palace(m: Halls) {
  m.block(0, -0.62, 0.04, 1.75, 1.64, 1.22);
  m.dome(0, -0.62, 1.26, 0.84);
  m.porch(0, 0.51, 0.04, 1.84, 0.66, 6);
  m.door(0, 0.215, 0.04, 0.4, 0.65);
  for (const x of [-0.62, 0, 0.62]) m.dome(x, 0.425, 0.812, 0.29);
  for (const s of [-1, 1]) {
    m.hall(s * 1.32, -0.45, 0.04, 0.81, 1.49, 0.71, m.p.secondary);
    m.round(s * 1.31, -1.25, 0.04, 0.245, 1.9, m.p.wall, 0.179, 8, STONE);
    m.round(s * 1.31, -1.25, 1.81, 0.24, 0.13, m.p.trim, 0.29);
    m.round(s * 1.31, -1.25, 1.94, 0.24, 0.67, COPPER, 0);
    m.flag(s * 0.58, 1.4, 0.04, 1.15);
  }
}

function manor(m: Halls) {
  m.hall(0, -0.71, 0.04, 3.39, 1.36, 1.08);
  for (const s of [-1, 1]) {
    m.hall(s * 1.36, -0.035, 0.04, 0.78, 1.1, 1.21, m.p.secondary);
    m.box(s * 1.02, -0.86, 1.48, 0.13, 0.19, 0.39, m.p.wall);
    m.box(s * 0.6, 1.43, 0.04, 0.22, 0.78, 0.2, '#58703c');
  }
  m.block(0, -0.14, 0.04, 1.3, 0.75, 1.37, m.p.secondary);
  m.door(0, 0.245, 0.04, 0.44, 0.65);
  m.porch(0, 0.55, 0.04, 1.22, 1.29, 4);
  m.slope(0, 0.03, 1.442, 1.4, 1.31, 0.35, 0, 1.31, m.p.trim, STONE, m.p.roof, TILE);
  m.block(0, -0.63, 1.6, 0.54, 0.54, 0.46, m.p.trim);
  m.dome(0, -0.63, 2.06, 0.37);
  m.flag(0, -0.63, 2.59);
}

function station(m: Halls) {
  m.hall(-0.45, -0.92, 0.04, 2.61, 1.04, 1.33);
  m.hall(0.55, 0.01, 0.04, 2.38, 0.83, 0.84, m.p.secondary);
  for (const x of [1.16, 1.58]) m.stack(x, -1.18, x === 1.16 ? 2.04 : 1.74);
  m.hall(-1.31, -0.005, 0.04, 0.84, 0.69, 1.07, m.p.secondary);
  m.block(-0.5, -0.14, 0.04, 0.69, 1.21, 2.19);
  m.door(-0.5, 0.48, 0.04, 0.36, 0.65);
  m.box(-0.5, -0.14, 1.61, 0.78, 1.26, 0.08, m.p.trim);
  m.slope(-0.5, -0.14, 2.23, 0.91, 1.39, 0.61, 0.23, 0.43, IRON);
  m.flag(-0.5, -0.14, 2.83);
  // The clock sits proud of the brick and keeps the station legible at normal zoom.
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, b = a + Math.PI / 6;
    m.face([[-0.5+0.22*Math.cos(a),1.94+0.22*Math.sin(a),0.5],
      [-0.5+0.22*Math.cos(b),1.94+0.22*Math.sin(b),0.5],[-0.5,1.94,0.5]], BRAND.limestone);
  }
  m.box(-0.5, 0.51, 1.93, 0.035, 0.02, 0.17, SHADE);
  m.box(-0.44, 0.51, 1.93, 0.13, 0.02, 0.034, SHADE);
}

function civicCentre(m: Halls) {
  m.hall(-1.34, -0.81, 0.04, 0.83, 1.69, 1.39, m.p.secondary);
  m.hall(1.3, -0.52, 0.04, 0.87, 1.83, 1.86);
  m.block(0, -0.73, 0.04, 1.76, 1.61, 1.38);
  m.block(0, -0.8, 1.42, 1.42, 1.26, 0.71);
  m.hall(0, -0.85, 2.13, 0.93, 0.92, 0.64);
  for (const x of [-0.59, 0, 0.59]) m.box(x, -0.12, 0.04, 0.115, 0.52, 2.2, m.p.trim);
  m.box(0, 0.28, 0.04, 1.65, 0.51, 0.51, '#425963', GLASS);
  m.box(0, 0.37, 0.55, 1.8, 0.73, 0.08, TEAM);
  m.box(0, 0.37, 0.63, 1.67, 0.6, 0.018, m.p.trim);
  m.box(0, 0.37, 0.648, 1.26, 0.47, 0.02, '#658895', GLASS);
  m.flag(0.23, -0.63, 2.81);
}

function skyline(m: Halls) {
  m.hall(-1.34, -0.73, 0.04, 0.73, 1.48, 1.67, m.p.secondary);
  m.hall(1.36, -0.93, 0.04, 0.88, 1.22, 2.26);
  m.hall(0.77, -0.16, 0.04, 0.87, 0.96, 1.53, m.p.secondary);
  m.block(-0.36, -0.84, 0.04, 1.1, 1.14, 3.13);
  m.box(-0.29, -0.25, 0.04, 0.65, 0.35, 2.82, '#4b849c', GLASS);
  m.box(-0.36, -0.84, 3.17, 0.86, 0.89, 0.16, m.p.roof, BOARD);
  for (const s of [-1, 1]) m.box(-0.29 + s * 0.34, -0.25, 0.04, 0.041, 0.39, 2.86, m.p.trim);
  m.box(-0.68, -0.9, 3.33, 0.045, 0.045, 0.56, IRON);
  m.hall(-0.21, 0.33, 0.04, 1.92, 0.62, 0.58, m.p.secondary);
  m.box(-0.21, 0.66, 0.48, 1.93, 0.18, 0.093, TEAM);
  m.flag(0.88, 0.61, 0.04, 1.55);
}

const centres = [terrace, acropolis, citadel, palace, manor, station, civicCentre, skyline];

/** Frame a civic landmark with a lower street frontage and leave a clear entrance for the roads. */
export function city(m: Halls) {
  const { age, p } = m;
  const paving = age < 2 ? '#bca179' : age < 6 ? '#a29782' : '#979793';
  m.box(0, 0, -0.075, 3.98, 3.91, 0.115, paving, STONE);
  m.box(0, 0, 0.04, 0.79, 3.91, 0.009, p.trim, STONE);
  // Cross lanes meet a narrower street between the front plots.
  m.box(0, 0.72, 0.049, 3.94, 0.29, 0.009, p.secondary, STONE);
  centres[age](m);
  for (const s of [-1, 1]) {
    const medieval = age === 2;
    const x = s * (medieval ? 1.2 : 1.36);
    const z = medieval ? 1.03 : 1.31;
    if (m.variant === 1 && s === -1 && !medieval) {
      // A pair of shop houses on the smaller lots, staggered along the lane.
      for (const k of [-1, 1]) {
        const a = x + k * 0.267;
        m.hall(a, z - k * 0.08, 0.04, 0.42, 0.69, k === 1 ? 0.46 : 0.71, k === 1 ? p.wall : p.secondary);
        m.door(a, z - k * 0.08 + 0.36, 0.04, 0.13, 0.27);
      }
    } else if (age >= 6 && s === 1) {
      m.box(x, z, 0.04, 1.04, 0.88, 0.09, p.trim);
      m.box(x, z, 0.13, 0.92, 0.77, 0.025, '#678044');
      for (const a of [-0.24, 0.22]) m.cypress(x + a, z - a * 0.64, 0.65 + a);
    } else {
      const narrow = s === 1 && (age === 0 || age === 3 || age === 5);
      const h = s === -1 ? 0.57 : age === 1 ? 0.54 : 0.76;
      const w = medieval ? 0.84 : narrow ? 0.77 : 1.03;
      m.hall(x, z, 0.04, w, 0.81, h, p.secondary, medieval ? '#995638' : p.roof);
      m.door(x - s * 0.14, z + 0.42, 0.04, 0.16, 0.33);
      if (narrow || age === 0) {
        m.box(x, z + 0.51, 0.41, w, 0.27, 0.034, TEAM);
        for (const a of [-1, 1]) m.box(x + a * (w / 2 - 0.035), z + 0.61, 0.04, 0.032, 0.032, 0.37, OAK);
      }
      if (age >= 5 && !narrow) m.box(x, 1.77, 0.39, 0.9, 0.23, 0.057, TEAM);
    }
    if (age === 1 || medieval) m.hall(s * 1.58, -0.24, 0.04, 0.59, 1.6, 0.58, p.secondary, '#a04f36');
    if (age >= 5) {
      m.box(s * 0.59, 1.55, 0.04, 0.26, 0.6, 0.12, '#586938');
      m.box(s * 0.59, 1.14, 0.04, 0.036, 0.036, 0.74, IRON);
      m.box(s * 0.59, 1.14, 0.78, 0.101, 0.101, 0.13, p.trim);
    }
    m.cypress(s * 1.78, age === 4 ? 0.72 : 0.55, 0.85 + s * 0.17);
    m.cypress(s * 1.75, -1.68, 1.02 - s * 0.17);
  }
  if (m.variant === 2) {
    // The paired standards on dressed piers distinguish a capital at any zoom.
    for (const s of [-1, 1]) {
      const x = s * 0.58;
      const y = age === 2 ? 1.11 : 0.06;
      m.box(x, 1.76, y, 0.22, 0.24, 0.32, p.trim, STONE);
      m.box(x, 1.76, y + 0.32, 0.26, 0.27, 0.062, BRAND.bronze);
      m.flag(x, 1.76, y + 0.382, 1.19);
      if (m.region) m.monument(s * .88, 1.76, y);
    }
  }
  if (age === 1 || age === 3) {
    m.round(0, 1.33, 0.054, 0.268, 0.19, p.secondary, 0.265, 10, STONE);
    m.round(0, 1.33, 0.244, 0.22, 0.015, '#325858');
    for (const x of [-0.2, 0.2]) m.box(x, 1.33, 0.22, 0.039, 0.055, 0.34, OAK);
    m.box(0, 1.33, 0.56, 0.51, 0.054, 0.06, OAK);
  }
  if (age >= 4) {
    m.round(0, 1.38, 0.05, 0.33, 0.1, p.trim, 0.35, 12);
    m.round(0, 1.38, 0.15, 0.3, 0.015, '#499292', 0.3, 12);
    m.round(0, 1.38, 0.16, 0.08, 0.26, p.trim, 0.048);
    m.round(0, 1.38, 0.42, 0.05, 0.055, p.trim, 0.155);
  }
}
