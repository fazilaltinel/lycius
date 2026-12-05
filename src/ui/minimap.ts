import { PLAYER_COLORS, colorOf } from '../data/players';
import { UI } from '../data/palette';
import { EntityKind } from '../data/entities';
import { MapData } from '../sim/mapgen';
import { climateLook } from '../render/climate';
import { RenderEnt } from '../render/entities';

export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  private px: number;
  private showOil = false;

  setOilVisible(v: boolean) {
    if (v === this.showOil) return;
    this.showOil = v;
    this.drawBase();
  }
  private fogCanvas: HTMLCanvasElement;
  private terrCanvas: HTMLCanvasElement;
  private fogImg: ImageData;

  constructor(
    parent: HTMLElement,
    private map: MapData,
    handlers: { jump: (x: number, z: number) => void; order: (x: number, z: number) => void },
  ) {
    this.px = 2; // canvas pixels per tile
    const s = map.size * this.px;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = s;
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = map.size;
    this.drawBase();
    this.terrCanvas = document.createElement('canvas');
    this.terrCanvas.width = this.terrCanvas.height = map.size;
    this.fogCanvas = document.createElement('canvas');
    this.fogCanvas.width = this.fogCanvas.height = map.size;
    this.fogImg = this.fogCanvas.getContext('2d')!.createImageData(map.size, map.size);

    const toTile = (e: MouseEvent) => {
      const r = this.canvas.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * map.size, ((e.clientY - r.top) / r.height) * map.size] as const;
    };
    let dragging = false;
    this.canvas.addEventListener('mousedown', (e) => {
      e.stopPropagation();
      const [x, z] = toTile(e);
      if (e.button === 0) { dragging = true; handlers.jump(x, z); }
      if (e.button === 2) handlers.order(x, z);
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const [x, z] = toTile(e);
      handlers.jump(Math.max(0, Math.min(map.size, x)), Math.max(0, Math.min(map.size, z)));
    });
    window.addEventListener('mouseup', () => (dragging = false));
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private drawBase() {
    const m = this.map;
    const ctx = this.base.getContext('2d')!;
    const img = ctx.createImageData(m.size, m.size);
    const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
    const pal = Object.fromEntries(Object.entries(climateLook(m.climate).ground).map(([k, v]) => [k, rgb(v)]));
    const forest = rgb('#3f6b3c');
    for (let i = 0; i < m.size * m.size; i++) {
      let c = pal[m.terrain[i]];
      if (m.forest[i]) c = forest;
      // subtle relief shading from the height gradient
      const x = i % m.size;
      const hL = m.height[x > 0 ? i - 1 : i];
      const shade = 1 + (m.height[i] - hL) * 0.02;
      img.data[i * 4] = c[0] * shade;
      img.data[i * 4 + 1] = c[1] * shade;
      img.data[i * 4 + 2] = c[2] * shade;
      img.data[i * 4 + 3] = 255;
    }
    for (const d of m.deposits) {
      const i = (d.y * m.size + d.x) * 4;
      const oil = d.kind === 2;
      if (oil && !this.showOil) continue;
      img.data[i] = oil ? 20 : 205; img.data[i + 1] = oil ? 22 : 214; img.data[i + 2] = oil ? 26 : 244;
    }
    ctx.putImageData(img, 0, 0);
  }

  /** National borders: a light tint inside, a solid line on the edge. */
  setTerritory(owner: Int8Array) {
    const S = this.map.size;
    const ctx = this.terrCanvas.getContext('2d')!;
    const img = ctx.createImageData(S, S);
    const rgb = PLAYER_COLORS.map((_, o) => colorOf(o).tint).map((c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)]);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        const o = owner[i];
        if (o < 0) continue;
        const edge = x === 0 || y === 0 || x === S - 1 || y === S - 1 ||
          owner[i - 1] !== o || owner[i + 1] !== o || owner[i - S] !== o || owner[i + S] !== o;
        const c = rgb[o] ?? [255, 255, 255];
        img.data[i * 4] = c[0]; img.data[i * 4 + 1] = c[1]; img.data[i * 4 + 2] = c[2];
        img.data[i * 4 + 3] = edge ? 230 : 46;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  /** 0 unexplored, 1 explored, 2 visible (sim packing). */
  setFog(state: Uint8Array | null) {
    const d = this.fogImg.data;
    for (let i = 0; i < this.map.size * this.map.size; i++) {
      const v = state ? state[i] : 2;
      d[i * 4] = 13; d[i * 4 + 1] = 17; d[i * 4 + 2] = 16;
      d[i * 4 + 3] = v === 2 ? 0 : v === 1 ? 140 : 255;
    }
    this.fogCanvas.getContext('2d')!.putImageData(this.fogImg, 0, 0);
  }

  draw(ents: Iterable<RenderEnt>, view: { x: number; y: number }[] | null) {
    const ctx = this.ctx;
    const p = this.px;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.base, 0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.terrCanvas, 0, 0, this.canvas.width, this.canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.fogCanvas, 0, 0, this.canvas.width, this.canvas.height);
    ctx.imageSmoothingEnabled = false;
    for (const e of ents) {
      if (!e.seen) continue;
      const col = colorOf(e.owner).tint;
      ctx.fillStyle = col;
      if (e.kind === EntityKind.City) {
        ctx.fillRect(e.rx * p - 5, e.rz * p - 5, 10, 10);
        ctx.strokeStyle = UI.void;
        ctx.lineWidth = 1;
        ctx.strokeRect(e.rx * p - 5.5, e.rz * p - 5.5, 11, 11);
      } else {
        ctx.fillRect(e.rx * p - 1.5, e.rz * p - 1.5, 3, 3);
      }
    }
    if (view) {
      ctx.strokeStyle = UI.text;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      view.forEach((v, i) => (i ? ctx.lineTo(v.x * p, v.y * p) : ctx.moveTo(v.x * p, v.y * p)));
      ctx.closePath();
      ctx.stroke();
    }
  }
}
