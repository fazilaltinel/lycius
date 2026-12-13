import { ARCHITECTURE, TRADITIONS } from '../data/architecture';
import { BRAND } from '../data/palette';
import { BOARD, GLASS, Masonry, STONE, TEAM } from './masonry';

/** Structural materials common to several ages. */
export const OAK = '#755033', SHADE = '#392e26', COPPER = '#4a887e', IRON = '#434848';
const GLINT = '#78a3b2';

/** Common construction details, shared by the city districts and their outlying buildings. */
export class Halls extends Masonry {
  readonly p;
  constructor(readonly age: number, readonly variant = 0, readonly region = 0) {
    super();
    const base = ARCHITECTURE[age], style = TRADITIONS[region];
    this.p = style ? { ...base, roof: style.roof, trim: style.trim } : base;
  }

  flag(x: number, z: number, y: number, size = 1) {
    this.box(x, z, y, 0.026, 0.026, size * 0.83, OAK);
    this.round(x, z, y + size * 0.82, 0.043, 0.09, BRAND.bronze, 0, 5);
    this.motion = [1, x, 0];
    for (let i = 0; i < 3; i++) {
      const a = x + i * size * 0.15, b = a + size * 0.15;
      const u = z + (i % 2 ? 0.055 : 0), v = z + (i % 2 ? 0 : 0.055);
      const h = y + size * (0.5 - i * 0.024);
      const band = TRADITIONS[this.region]?.band === i;
      const cloth = band ? this.p.trim : TEAM;
      this.face([[a,h,u],[b,h-0.024,v],[b,h+size*0.26-0.024,v],[a,h+size*0.26,u]], cloth, 0, 0.68);
      this.face([[b,h-0.024,v],[a,h,u],[a,h+size*0.26,u],[b,h+size*0.26-0.024,v]], cloth);
    }
    this.motion = [0, 0, 0];
  }

  /** A pair of gate monuments frames the approach to a capital or wonder. */
  monument(x: number, z: number, y: number) {
    const { trim, roof, secondary } = this.p;
    const metal = this.age >= 5 ? IRON : BRAND.bronze;
    if (this.region === 1) {
      this.box(x,z,y,.26,.26,.32,secondary,STONE);
      for (const s of [-1,1]) this.box(x + s * .09,z,y + .32,.08,.26,.095,trim);
    } else if (this.region === 2) {
      this.round(x,z,y,.105,.43,trim,.079,8,STONE);
      this.box(x,z,y + .43,.26,.26,.063,metal);
    } else if (this.region === 3) {
      this.round(x,z,y,.14,.2,secondary,.14,8);
      this.round(x,z,y + .2,.195,.27,roof,.025,8);
    } else if (this.region === 4) {
      this.round(x,z,y,.125,.21,trim,.125,10);
      this.round(x,z,y + .21,.16,.12,roof,.115,10);
      this.round(x,z,y + .33,.115,.063,BRAND.bronze,.025,10);
    } else if (this.region === 5) {
      for (let i=0; i<4; i++) this.box(x,z,y + .1*i,.32-i*.05,.32-i*.05,.1,i%2 ? trim : secondary,STONE);
    } else if (this.region === 6) {
      for (const s of [-1,1]) this.box(x+s*.092,z,y,.063,.16,.38,trim);
      this.slope(x,z,y+.38,.32,.25,.18,.09,.08,roof);
    }
  }

  cypress(x: number, z: number, h: number) {
    this.round(x, z, 0.03, 0.16, 0.11, '#76664e', 0.14, 6);
    this.round(x, z, 0.14, h * 0.09, h * 0.38, '#375331', h * 0.15, 6);
    this.round(x, z, 0.14 + h * 0.38, h * 0.15, h * 0.62, '#48683b', 0, 6);
  }

  door(x: number, z: number, y: number, w: number, h: number) {
    this.box(x, z, y, w + 0.09, 0.065, h + 0.06, this.p.trim);
    this.box(x, z + 0.034, y, w, 0.018, h, this.age >= 6 ? '#29404a' : SHADE, BOARD);
    this.box(x, z + 0.046, y, 0.02, 0.014, h, this.age >= 5 ? IRON : OAK);
  }

  // Recesses and lintels only need a pair of front-facing panels at RTS scale.
  private windows(x: number, z: number, y: number, w: number, h: number) {
    const n = Math.max(2, Math.round(w / 0.32));
    const span = w / n;
    for (let i = 0; i < n; i++) {
      const a = x - w / 2 + (i + 0.5) * span;
      const r = span * (this.age === 0 ? 0.15 : 0.24);
      const b = y + h * (this.age === 0 ? 0.49 : 0.22), t = y + h * 0.79;
      const sill = this.age === 2 ? SHADE : this.p.trim;
      this.face([[a-r,b,z],[a+r,b,z],[a+r,t,z],[a-r,t,z]], this.age >= 4 ? '#436171' : '#41352e', 0, 1.65);
      this.face([[a-r-0.025,t,z],[a+r+0.025,t,z],[a+r+0.025,t+0.03,z],[a-r-0.025,t+0.03,z]], sill);
      if (this.age >= 4) {
        this.face([[a-0.01,b,z+0.004],[a+0.01,b,z+0.004],[a+0.01,t,z+0.004],[a-0.01,t,z+0.004]], sill);
        this.face([[a-r,b,z],[a+r,b,z],[a+r,b+0.024,z+0.018],[a-r,b+0.024,z+0.018]], sill);
      }
      if (this.age === 2) this.box(a - span / 2 + 0.02, z, y, 0.04, 0.036, h, SHADE);
    }
  }

  block(x: number, z: number, y: number, w: number, d: number, h: number, wall = this.p.wall) {
    const { age, p } = this;
    const count = Math.max(1, Math.round(h / (age >= 6 ? 0.35 : 0.57)));
    const floor = h / count;
    this.box(x, z, y, w, d, h, wall, age === 7 ? GLASS : age === 6 ? 0 : STONE, 0.48);
    for (let i = 0; i < count; i++) {
      const b = y + i * floor;
      if (age < 6) {
        this.windows(x, z + d / 2 + 0.009, b, w, floor);
        if (i || age === 2) this.box(x, z, b, w + 0.025, d + 0.025, 0.044, age === 2 ? OAK : p.trim);
      } else if (age === 6) {
        this.box(x, z, b + floor * 0.28, w + 0.018, d + 0.018, floor * 0.53, '#3f5a67', GLASS);
      }
    }
    if (age >= 4) for (const s of [-1, 1]) {
      this.box(x + s * (w / 2 - 0.04), z, y, 0.08, d + 0.05, h, age === 5 ? p.secondary : p.trim);
    }
    this.box(x, z, y + h - 0.055, w + 0.07, d + 0.07, 0.055, age === 2 ? SHADE : p.trim);
  }

  roof(x: number, z: number, y: number, w: number, d: number, covering = this.p.roof) {
    const { age, p } = this;
    if (age === 0) {
      this.box(x, z, y, w, d, 0.075, covering, BOARD);
      for (const s of [-1, 1]) {
        this.box(x + s * (w - 0.08) / 2, z, y, 0.08, d, 0.15, p.wall);
        this.box(x, z + s * (d - 0.075) / 2, y, w - 0.16, 0.075, 0.15, p.wall);
      }
      for (let a = 0.12; a < w; a += 0.22) this.box(x - w / 2 + a, z + d / 2, y - 0.095, 0.062, 0.16, 0.06, SHADE);
    } else if (age < 6) {
      const style = TRADITIONS[this.region];
      const h = (style?.pitch ?? 1) * Math.min(d, 1.4) * [0, 0.3, 0.6, 0.38, 0.41, 0.32][age];
      const ridge = style && age < 5 ? w * style.ridge : age === 2 || age === 5 ? w : w - Math.min(w * 0.7, d * 0.69);
      this.box(x, z, y, w + 0.13, d + 0.13, 0.045, age === 1 ? p.trim : SHADE);
      if (age === 4) {
        this.slope(x, z, y + 0.045, w + 0.13, d + 0.13, h, w * 0.76, d * 0.55, covering);
        this.box(x, z, y + h + 0.045, w * 0.77, d * 0.56, 0.03, IRON);
        const bays = Math.floor(w / 0.47);
        for (let i = 0; i < bays; i++) {
          const a = x + (i - (bays - 1) / 2) * 0.43;
          if (w > 3 && Math.abs(a - x) < 0.8) continue; // Leave space for the central portico.
          this.box(a, z + d * 0.365, y + h * 0.36, 0.2, 0.24, h * 0.57, p.trim);
          this.box(a, z + d * 0.365 + 0.125, y + h * 0.43, 0.123, 0.012, h * 0.38, IRON);
          this.slope(a, z + d * 0.365, y + h * 0.93, 0.24, 0.3, 0.09, 0, 0.3, p.trim, 0, covering);
        }
      } else {
        this.slope(x, z, y + 0.045, w + 0.13, d + 0.13, h, ridge, 0, covering);
        this.box(x, z, y + h + 0.025, ridge + 0.06, 0.077, 0.06, covering);
        if (age === 5 && w > 1.6) {
          this.box(x, z, y + h - 0.08, w * 0.54, 0.36, 0.21, GLINT, GLASS);
          this.box(x, z, y + h + 0.13, w * 0.58, 0.39, 0.047, IRON);
        } else if (age >= 2 && w > 0.81) {
          this.box(x - w * 0.29, z, y + h * 0.49, 0.125, 0.14, h * 0.53 + 0.24, p.secondary, STONE);
          this.box(x - w * 0.29, z, y + h * 1.02 + 0.24, 0.168, 0.18, 0.055, SHADE);
        }
      }
    } else {
      const deck = age === 7 ? '#60737b' : '#95968c';
      this.box(x, z, y, w, d, 0.04, deck, STONE);
      for (const s of [-1, 1]) this.box(x, z + s * (d / 2 - 0.024), y + 0.04, w, 0.048, 0.057, p.trim);
      if (w > 1.1 && age === 7) {
        this.box(x, z, y + 0.04, w * 0.83, d * 0.68, 0.04, p.trim);
        this.box(x, z, y + 0.08, w * 0.8, d * 0.63, 0.01, '#234962', GLASS);
        return;
      }
      if (w > 1.1 || d > 1.3) {
        for (const s of [-1, 1]) this.round(x + w * 0.28, z + s * 0.17, y + 0.04, 0.126, 0.14, IRON);
      }
      this.box(x - w * 0.18, z - d * 0.14, y + 0.04, w * 0.39, d * 0.37, 0.14, p.trim);
      this.box(x - w * 0.18, z - d * 0.14, y + 0.18, w * 0.34, d * 0.31, 0.012, age === 7 ? GLINT : IRON, GLASS);
    }
  }

  hall(x: number, z: number, y: number, w: number, d: number, h: number, wall = this.p.wall, covering = this.p.roof) {
    this.block(x, z, y, w, d, h, wall);
    this.roof(x, z, y + h, w, d, covering);
  }

  porch(x: number, z: number, y: number, w: number, h: number, count: number) {
    const stone = this.age === 0 || this.age === 2 ? OAK : this.p.trim;
    for (let i = 0; i < count; i++) {
      const a = x + (w - 0.18) * (i / (count - 1) - 0.5);
      this.round(a, z, y, 0.074, h, stone, 0.058, 6);
      this.box(a, z, y + h - 0.09, 0.16, 0.16, 0.09, stone);
    }
    this.box(x, z - 0.17, y + h, w + 0.1, 0.59, 0.112, stone);
    this.box(x, z + 0.116, y + h + 0.021, w, 0.03, 0.054, TEAM);
  }

  dome(x: number, z: number, y: number, r: number) {
    this.round(x, z, y, r * 0.93, r * 0.34, this.p.trim, r * 0.93, 12, STONE);
    this.round(x, z, y + r * 0.34, r * 1.04, r * 0.075, BRAND.bronze, r, 12);
    let radius = r, base = y + r * 0.415;
    for (let i = 1; i <= 4; i++) {
      const a = Math.PI * i / 8;
      const top = y + r * (0.415 + 0.81 * Math.sin(a));
      const next = i === 4 ? 0 : r * Math.cos(a);
      this.round(x, z, base, radius, top - base, COPPER, next, 12);
      radius = next;
      base = top;
    }
    this.round(x, z, base - 0.015, r * 0.1, r * 0.36, BRAND.bronze, 0, 6);
  }

  stack(x: number, z: number, h: number) {
    this.round(x, z, 0, 0.165, h, this.age >= 6 ? '#ccc4ac' : '#924835', 0.098, 8, STONE);
    this.round(x, z, h - 0.15, 0.125, 0.12, this.p.trim);
    this.round(x, z, h - 0.03, 0.134, 0.065, IRON);
  }
}
