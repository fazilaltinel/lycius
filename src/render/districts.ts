import { hash2 } from '../sim/rng';
import { BRAND } from '../data/palette';
import { Halls, IRON, OAK, SHADE } from './halls';
import { RUNWAY_Z } from './flight';
import { BOARD, GLASS, LAMP, STONE, TEAM } from './masonry';

function yard(m: Halls, size = 2.85) {
  m.box(0, 0, -0.05, size, size, 0.1, m.age >= 6 ? '#878783' : '#aa916d', STONE);
}

function rails(m: Halls, z: number, x: number, w: number) {
  const paint = m.age >= 6 ? IRON : OAK;
  const n = Math.ceil(w / 0.54);
  for (let i = 0; i <= n; i++) m.box(x + w * (i / n - 0.5), z, 0, 0.057, 0.06, 0.37, paint);
  for (const y of [0.12, 0.27]) m.box(x, z, y, w, 0.048, 0.052, paint);
}

function library(m: Halls) {
  yard(m);
  for (let i = 0; i < 3; i++) m.box(0, -0.11, 0.08 * i, 2.5 - i * 0.17, 2.52 - i * 0.19, 0.08, m.p.trim, STONE);
  m.block(0, -0.44, 0.24, 1.99, 1.42, 1.13);
  m.door(0, 0.289, 0.24, 0.47, 0.81);
  m.porch(0, 0.65, 0.24, 1.96, 1, 6);
  if (m.age === 3 || m.age === 4) {
    m.dome(0, -0.39, 1.37, 0.7);
    m.box(0, 0.51, 1.352, 2.12, 0.56, 0.061, m.p.roof);
  } else if (m.age >= 6) {
    m.box(0, -0.16, 1.37, 2.12, 2, 0.1, m.p.trim);
    m.box(0, -0.16, 1.47, 1.91, 1.79, 0.038, m.p.roof);
    m.slope(0, -0.16, 1.508, 1.62, 1.48, m.age === 7 ? 0.58 : 0.24, 0.75, 0.56, '#77a7b4', GLASS);
  } else {
    m.roof(0, -0.16, 1.37, 2.1, 1.98);
  }
  for (const s of [-1, 1]) m.cypress(s * 1.22, 1.14, 0.93);
}

function market(m: Halls) {
  yard(m);
  m.hall(0, -0.81, 0, 2.43, 0.91, 0.85);
  m.door(0, -0.345, 0, 0.42, 0.61);
  for (const x of [-0.79, 0.79]) for (const z of [0.08, 0.98]) {
    for (const s of [-1, 1]) m.box(x + s * 0.43, z, 0, 0.05, 0.07, 0.66, OAK);
    m.box(x, z + 0.2, 0, 0.92, 0.35, 0.23, OAK, BOARD);
    for (let i = 0; i < 4; i++) {
      const a = x - 0.32 + i * 0.21;
      m.slope(a, z + 0.24, 0.23, 0.19, 0.25, 0.11, 0.12, 0.15, ['#af4b28','#708435','#e7b745','#9b5a30'][i], 0);
    }
    for (let i = 0; i < 7; i++) {
      const a = x - 0.49 + i * 0.14;
      const paint = i % 2 ? BRAND.limestone : z > 0.5 ? TEAM : '#a1442e';
      m.slope(a + 0.07, z, 0.54, 0.14, 0.67, 0.19, 0.14, 0, paint, 0);
      m.face([[a,0.46,z+0.335],[a+0.14,0.46,z+0.335],[a+0.14,0.54,z+0.335],[a,0.54,z+0.335]], paint);
    }
  }
}

function barracks(m: Halls) {
  yard(m);
  m.hall(-0.29, -0.61, 0, 1.91, 1.31, 0.92);
  m.porch(-0.29, 0.34, 0, 1.81, 0.62, 4);
  m.door(-0.29, 0.056, 0, 0.43, 0.56);
  m.block(0.97, -0.59, 0, 0.73, 1.23, 1.42, m.p.secondary);
  m.box(0.97, -0.59, 1.42, 0.86, 1.33, 0.09, m.p.trim);
  if (m.age === 2) {
    for (const x of [0.64, 0.97, 1.3]) m.box(x, 0.02, 1.51, 0.16, 0.14, 0.17, m.p.wall);
  } else m.roof(0.97, -0.59, 1.51, 0.73, 1.23);
  m.flag(0.83, -0.57, 1.61, 1.24);
  for (const s of [-1, 1]) {
    m.box(s * 1.29, 0.73, 0, 0.14, 1.25, 0.36, m.p.secondary, STONE);
    m.box(s * 0.92, 1.29, 0, 0.69, 0.14, 0.36, m.p.wall, STONE);
    m.box(s * 0.58, 1.29, 0, 0.19, 0.19, 0.58, m.p.trim);
    m.box(s * 0.58, 1.39, 0.13, 0.15, 0.028, 0.42, TEAM);
  }
}

function stable(m: Halls) {
  yard(m);
  m.hall(0, -0.74, 0, 2.47, 1.09, 0.73, m.p.secondary);
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.47;
    m.box(x, -0.17, 0, 0.36, 0.055, 0.56, SHADE);
    m.box(x, -0.12, 0, 0.36, 0.062, 0.26, OAK, BOARD);
    m.box(x - 0.2, 0.23, 0, 0.06, 0.07, 0.59, OAK);
  }
  m.box(1.14, 0.23, 0, 0.06, 0.07, 0.59, OAK);
  m.box(0, 0.02, 0.59, 2.55, 0.61, 0.068, TEAM);
  m.box(0, 0.02, 0.658, 2.53, 0.54, 0.016, OAK, BOARD);
  for (const x of [-0.88, 0, 0.88]) m.box(x, 0.02, 0.674, 0.06, 0.58, 0.02, m.p.trim);
  for (const s of [-1, 1]) {
    rails(m, 1.32, s * 0.88, 0.81);
    for (const y of [0.12, 0.27]) m.box(s * 1.29, 0.57, y, 0.054, 1.54, 0.052, OAK);
  }
  m.box(-0.94, 0.69, 0, 0.29, 0.73, 0.18, OAK);
  m.box(-0.94, 0.69, 0.18, 0.23, 0.67, 0.012, '#528581');
  for (const z of [0.61, 0.96]) m.box(0.92, z, 0, 0.47, 0.32, 0.29, '#d9a64e', BOARD);
}

function crane(m: Halls, x: number, z: number) {
  const paint = m.age < 5 ? OAK : '#b88135';
  for (const s of [-1, 1]) m.box(x + s * 0.105, z, 0, 0.068, 0.16, 1.57, paint);
  m.box(x, z - 0.43, 1.49, 0.14, 1.54, 0.1, paint);
  // Tie the projecting boom back to the mast. The pier can face any of the four shores.
  for (const s of [-1, 1]) {
    const a = x + s * 0.053;
    const brace: [number, number, number][] = [[a,1.49,z-0.87],[a,1.49,z-0.78],[a,0.81,z],[a,0.72,z]];
    m.face(s === 1 ? brace : [brace[1], brace[0], brace[3], brace[2]], paint);
  }
  m.box(x, z + 0.23, 1.27, 0.31, 0.21, 0.23, IRON);
  m.box(x, z - 1.11, 0.83, 0.022, 0.022, 0.68, IRON);
  m.box(x, z - 1.11, 0.64, 0.27, 0.25, 0.22, OAK, BOARD);
}

function workshop(m: Halls) {
  yard(m);
  m.hall(-0.39, -0.57, 0, 1.83, 1.41, 0.87, m.p.secondary, m.age < 5 ? '#844635' : m.p.roof);
  m.door(-0.39, 0.152, 0, 0.94, 0.7);
  m.stack(-1.14, -0.94, 1.87);
  crane(m, 0.93, 0.55);
  m.flag(0.21, 0.28, 0, 1.48);
  for (let i = 0; i < 4; i++) m.box(-0.62, 0.65 + i * 0.17, 0, 1.11, 0.151, 0.19, OAK, BOARD);
}

function windmill(m: Halls) {
  m.round(0.7, -0.93, 0.03, 0.39, 1.17, m.p.trim, 0.265, 10, STONE);
  m.round(0.7, -0.93, 1.2, 0.36, 0.4, m.p.roof, 0, 10);
  m.door(0.7, -0.593, 0.034, 0.16, 0.29);
  m.motion = [2, 0.7, 1.08];
  for (const s of [-1, 1]) {
    m.box(0.7 + s * 0.33, -0.478, 1.054, 0.68, 0.047, 0.052, SHADE);
    m.box(0.7, -0.478, 1.08 + s * 0.33, 0.052, 0.047, 0.68, SHADE);
    m.box(0.7 + s * 0.46, -0.47, 1.08 + s * 0.071, 0.42, 0.018, 0.144, m.p.trim, BOARD);
    m.box(0.7 - s * 0.071, -0.47, 1.08 + s * 0.46, 0.144, 0.018, 0.42, m.p.trim, BOARD);
  }
  m.box(0.7, -0.459, 1.08, 0.143, 0.098, 0.143, OAK);
  m.motion = [0, 0, 0];
}

function farm(m: Halls) {
  m.box(0, 0, -0.04, 2.89, 2.88, 0.074, '#805632', BOARD);
  m.hall(-0.61, -0.88, 0.034, 1.21, 0.81, 0.59, m.p.secondary);
  m.door(-0.61, -0.46, 0.034, 0.28, 0.39);
  m.flag(-0.12, -0.33, 0.034, 1.18);
  const mill = m.age >= 2 && m.age < 5 && m.variant !== 1;
  if (mill) windmill(m);
  if (m.age >= 5) {
    m.round(0.3, -0.96, 0.034, 0.24, 0.97, '#bfbead', 0.24, 10, BOARD);
    m.round(0.3, -0.96, 1, 0.27, 0.23, m.p.roof, 0, 10);
  }
  for (let i = 0; i < 12; i++) {
    const x = -1.265 + i * 0.23, d = mill || i < (m.age >= 5 ? 9 : 6) ? 1.56 : 2.62;
    const paint = i < 6 ? ['#dfa842', '#e8bd56', '#d49b39'][i % 3] : i % 2 ? '#92a543' : '#81953e';
    const h = i < 6 ? 0.17 : 0.11;
    m.slope(x, 1.31 - d / 2, 0.034, 0.211, d, h, 0.124, d - 0.08, paint, STONE);
    m.motion = [4, h, 0];
    // Break up the straight furrows with irregular ears of wheat and leafy tops.
    for (let j = 0; j < d * 12; j++) {
      const z = 1.26 - j / 12;
      const a = x + (hash2(i, j, 1) - 0.5) * 0.095;
      const y = h + 0.055 + hash2(i, j, 2) * 0.089;
      for (const s of [-1, 1]) {
        const tip = a + s * (.021 + .053 * hash2(i, j, 4));
        const paint = i < 6 ? s > 0 ? '#ffdb79' : '#e5b03c' : s > 0 ? '#a9bd59' : '#799036';
        m.face([[a-.047,h,z],[a+.047,h,z],[tip,y+.046,z+s*.051]], paint, 0, .48);
      }
    }
  }
  m.motion = [0, 0, 0];
  rails(m, 1.386, -0.57, 1.59);
  if (m.variant === 1) {
    m.box(-1.18, 1.03, 0.19, 0.37, 0.49, 0.21, OAK, BOARD);
    for (const x of [-1.385, -0.975]) m.box(x, 1.03, 0.07, 0.045, 0.27, 0.26, SHADE);
    m.box(-1.18, 1.03, 0.4, 0.34, 0.43, 0.18, '#cdaa58', BOARD);
  }
}

function woodCamp(m: Halls) {
  m.hall(-0.24, -0.42, 0, 1.26, 0.87, 0.68, m.p.secondary);
  m.door(-0.24, 0.03, 0, 0.31, 0.48);
  for (let i = 0; i < 6; i++) {
    const z = [0.31, 0.55, 0.79, 0.43, 0.67, 0.55][i], y = i < 3 ? 0 : i < 5 ? 0.21 : 0.42;
    m.slope(-0.26, z, y, 1.25, 0.228, 0.21, 1.24, 0.145, OAK, BOARD, '#dcb579');
  }
  m.round(0.71, 0.53, 0, 0.197, 0.27, OAK);
  m.round(0.71, 0.53, 0.27, 0.17, 0.018, '#dabb82');
  m.flag(0.41, -0.23, 0, 1.25);
}

function mine(m: Halls) {
  yard(m, 1.95);
  m.hall(-0.37, -0.39, 0, 0.96, 0.91, 0.78, m.p.secondary);
  m.door(-0.37, 0.08, 0, 0.51, 0.49);
  for (const s of [-1, 1]) {
    m.box(-0.37 + s * 0.19, 0.56, 0, 0.039, 0.85, 0.04, IRON);
    for (const z of [-0.66, -0.02]) m.box(0.52 + s * 0.21, z, 0, 0.08, 0.085, 1.27, m.age >= 5 ? IRON : OAK);
  }
  for (let i = 0; i < 5; i++) m.box(-0.37, 0.19 + i * 0.18, 0, 0.52, 0.082, 0.026, OAK);
  m.box(0.52, -0.34, 1.21, 0.57, 0.71, 0.115, TEAM);
  m.slope(0.52, -0.34, 1.325, 0.72, 0.83, 0.29, 0.51, 0, m.p.roof);
  for (let i = 0; i < 4; i++) m.round(0.24 + i * 0.154, 0.57 + (i % 2) * 0.14, 0, 0.23, 0.24 + (i % 3) * 0.09, '#68635e', 0.1, 5);
}

function dock(m: Halls) {
  m.box(0, 0.6, -0.36, 2.81, 1.51, 0.49, m.age >= 6 ? '#93928a' : OAK, BOARD);
  m.hall(-0.58, 0.54, 0.13, 1.37, 1.12, 0.8);
  m.door(-0.58, 1.12, 0.13, 0.52, 0.55);
  m.box(0.84, -1.24, 0.016, 1.02, 2.19, 0.114, '#af8961', BOARD);
  for (let i = 0; i < 5; i++) for (const x of [0.39, 1.29]) m.round(x, -0.2 - 0.51 * i, -0.63, 0.065, 0.91, SHADE, 0.065, 6);
  crane(m, 0.86, 0.27);
  m.flag(0.39, -2.24, 0.27);
  for (const x of [0.48, 0.89]) m.box(x, 1.01, 0.13, 0.38, 0.37, 0.36, OAK, BOARD);
}

function factory(m: Halls) {
  yard(m);
  m.block(0, -0.25, 0, 2.51, 1.59, 0.98);
  for (let i = 0; i < 3; i++) {
    const z = 0.56 - 0.54 * i;
    m.face([[-1.27,0.98,z],[1.27,0.98,z],[1.27,1.36,z-0.48],[-1.27,1.36,z-0.48]], m.p.roof, BOARD);
    m.box(0, z - 0.51, 0.98, 2.54, 0.06, 0.38, '#74a2ab', GLASS);
    for (const s of [-1, 1]) {
      const x = s * 1.27, a = s === 1 ? z : z - 0.48, b = s === 1 ? z - 0.48 : z;
      m.face([[x,0.98,a],[x,0.98,b],[x,1.36,z-0.48]], m.p.secondary, STONE);
    }
  }
  for (const x of [-1, -0.52]) m.stack(x, -1.2, 2.14 + x * 0.32);
  m.door(-0.54, 0.57, 0, 0.89, 0.62);
  m.box(-0.54, 0.66, 0.68, 1.15, 0.29, 0.088, TEAM);
  for (const x of [0.46, 1.03]) m.round(x, 0.98, 0, 0.26, 0.56, '#a5a79c', 0.26, 10, BOARD);
}

function airbase(m: Halls) {
  const early = m.age < 6, late = m.age === 7;
  const line = early ? BRAND.limestone : '#dedbd0';
  const mark = (x: number, z: number, w: number, d: number, paint: string, y = .027) => {
    m.face([[x-w/2,y,z+d/2],[x+w/2,y,z+d/2],[x+w/2,y,z-d/2],[x-w/2,y,z-d/2]], paint);
  };
  m.box(0, 0, -.18, 2.94, 2.94, .2, early ? '#968362' : '#818486', STONE);
  mark(0, RUNWAY_Z, 2.89, .57, early ? '#685e4b' : '#45494c');
  for (let i = -3; i <= 3; i++) {
    mark(i*.303, RUNWAY_Z, .159, .026, line, .032);
    mark(i*.406, .45, .014, .71, BRAND.bronze);
  }
  for (const side of [-1, 1]) {
    mark(0, RUNWAY_Z + side*.232, 2.8, .016, line, .032);
    for (let i = -2; i <= 2; i++) mark(side*1.214, RUNWAY_Z + i*.077, .216, .038, line, .032);
    for (let i = -3; i <= 3; i++) {
      m.box(i*.446, RUNWAY_Z + side*.267, .028, .038, .032, .026, i === -3 ? '#77cfaa' : '#ffe0a0', LAMP);
    }
  }
  // Sliding doors sit under a ribbed barrel roof. The early yard retains a pitched timber shed.
  const wall = early ? OAK : late ? '#9ba5a7' : '#768180';
  m.box(-.44,-.71,.02,1.84,1.24,.63,wall,BOARD);
  m.box(-.44,-.079,.032,1.63,.032,.553,'#293438');
  for (const side of [-1,1]) {
    m.box(-.44+side*.625,-.049,.033,.378,.044,.53,wall,BOARD);
    m.box(-.44+side*.625,-.021,.414,.356,.014,.099,'#486575',GLASS);
    for (let j = 0; j < 3; j++) m.box(-.44+side*(.458+j*.16),-.012,.046,.016,.018,.499,IRON);
  }
  m.box(-.44,-.064,.582,1.89,.115,.069,TEAM);
  if (early) m.slope(-.44,-.71,.65,1.96,1.37,.324,.085,1.37,m.p.roof,BOARD,OAK);
  else {
    const point = (i: number, z: number, rib = 0): [number, number, number] => {
      const a = Math.PI*i/10;
      return [-.44 - (.969+rib)*Math.cos(a), .65 + ((late ? .224 : .354)+rib)*Math.sin(a), z];
    };
    for (let i = 0; i < 10; i++) {
      m.face([point(i,-.03),point(i+1,-.03),point(i+1,-1.39),point(i,-1.39)],late ? '#71818b' : IRON,BOARD);
      m.face([[-.44,.65,-.032],point(i+1,-.032),point(i,-.032)],wall);
      m.face([[-.44,.65,-1.389],point(i,-1.389),point(i+1,-1.389)],wall);
      for (const z of [-.044,-.48,-.927,-1.343]) {
        m.face([point(i,z,.012),point(i+1,z,.012),point(i+1,z-.032,.012),point(i,z-.032,.012)],m.p.trim);
      }
    }
  }
  const top = early ? .89 : late ? 1.27 : 1.11;
  m.block(.984,-.8,.02,.407,.504,top);
  m.box(.984,-.8,top,.734,.732,.069,IRON);
  m.slope(.984,-.8,top+.069,.555,.568,.235,.684,.694,'#385766',GLASS);
  for (let i = -1; i <= 1; i++) {
    m.box(.984+i*.307,-.481,top+.058,.026,.054,.256,m.p.trim);
    m.box(1.299,-.8+i*.312,top+.058,.046,.025,.256,m.p.trim);
  }
  m.box(.984,-.8,top+.304,.746,.75,.069,TEAM);
  m.box(1.08,-.868,top+.373,.026,.026,.242,IRON);
  m.box(1.08,-.868,top+.615,.046,.046,.052,'#f25b3e',LAMP);
  if (late) m.round(.852,-.72,top+.372,.104,.094,m.p.trim,0,8);
}

/** Distinct working yards stay recognisable as the construction style changes. */
export const districts = { library, market, barracks, stable, workshop, farm, woodCamp, mine, dock, factory, airbase };
