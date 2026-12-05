import { Climate, Terrain } from '../data/terrain';
import { climateLook } from '../render/climate';
import { MapOptions } from '../sim/mapgen';

interface PreviewMap {
  size: number;
  climate: Climate;
  height: Uint8Array;
  terrain: Uint8Array;
  forest: Uint8Array;
}

const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

/**
 * The lobby's map preview: how the map for the chosen style, size, seed and
 * players looks, generated in a worker and drawn like the minimap
 * (relief-shaded ground, water, forest).
 */
export class MapPreview {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private note: HTMLElement;
  private worker: Worker | null = null;
  private seq = 0;
  private timer = 0;
  private last = '';

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'map-preview';
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 256;
    this.note = document.createElement('div');
    this.note.className = 'map-preview-note';
    this.el.append(this.canvas, this.note);
  }

  /** Show the map for these options (null: a random style, kept secret until the game starts). */
  show(opts: MapOptions | null) {
    const key = JSON.stringify(opts);
    if (key === this.last) return;
    this.last = key;
    clearTimeout(this.timer);
    if (!opts) {
      this.el.classList.add('secret');
      this.el.classList.remove('busy');
      const ctx = this.canvas.getContext('2d')!;
      ctx.fillStyle = '#181d1b';
      ctx.fillRect(0, 0, 256, 256);
      ctx.fillStyle = '#6f7a72';
      ctx.font = '600 64px Cinzel, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 128, 128);
      this.note.textContent = 'Random map: revealed when the game starts';
      return;
    }
    this.el.classList.remove('secret');
    this.el.classList.add('busy');
    // Typing a seed fires on every key: wait for a pause.
    this.timer = window.setTimeout(() => {
      this.worker ??= new Worker(new URL('./mappreview.worker.ts', import.meta.url), { type: 'module' });
      const id = ++this.seq;
      this.worker.onmessage = (ev: MessageEvent<{ id: number; map: PreviewMap }>) => {
        if (ev.data.id !== this.seq) return;
        this.draw(ev.data.map);
        this.el.classList.remove('busy');
      };
      this.worker.postMessage({ id, opts });
    }, 120);
  }

  private draw(m: PreviewMap) {
    const S = m.size;
    const base = document.createElement('canvas');
    base.width = base.height = S;
    const bctx = base.getContext('2d')!;
    const img = bctx.createImageData(S, S);
    const look = climateLook(m.climate);
    const pal = Object.fromEntries(Object.entries(look.ground).map(([k, v]) => [k, rgb(v)]));
    const forest = rgb(look.forestTint);
    const deep = rgb(look.water);
    for (let i = 0; i < S * S; i++) {
      const t = m.terrain[i];
      let c = t === Terrain.DeepWater ? deep : pal[t];
      if (m.forest[i]) c = forest;
      const x = i % S, y = (i / S) | 0;
      // Light from the upper left: relief shading from the height slope.
      const hL = m.height[x > 0 ? i - 1 : i], hU = m.height[y > 0 ? i - S : i];
      const shade = 1 + (m.height[i] - hL + m.height[i] - hU) * 0.018;
      img.data[i * 4] = Math.min(255, c[0] * shade);
      img.data[i * 4 + 1] = Math.min(255, c[1] * shade);
      img.data[i * 4 + 2] = Math.min(255, c[2] * shade);
      img.data[i * 4 + 3] = 255;
    }
    bctx.putImageData(img, 0, 0);
    const ctx = this.canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(base, 0, 0, 256, 256);
    const clim = m.climate[0].toUpperCase() + m.climate.slice(1);
    this.note.textContent = `${clim} · ${S}×${S} tiles`;
  }

  dispose() {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = null;
  }
}
