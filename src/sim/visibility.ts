/**
 * Per-player fog of war. `visible` is rebuilt every few ticks from unit
 * sight; `explored` only ever grows. Lives in the sim so the AI can be
 * limited to what it has seen, and so multiplayer clients agree.
 */
export const FOG_UNEXPLORED = 0;
export const FOG_EXPLORED = 1;
export const FOG_VISIBLE = 2;

export class Visibility {
  readonly visible: Uint8Array[];
  readonly explored: Uint8Array[];
  private circles = new Map<number, Int16Array>();

  constructor(readonly size: number, players: number) {
    this.visible = Array.from({ length: players }, () => new Uint8Array(size * size));
    this.explored = Array.from({ length: players }, () => new Uint8Array(size * size));
  }

  private circle(r: number): Int16Array {
    let c = this.circles.get(r);
    if (!c) {
      const pts: number[] = [];
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + r) pts.push(dx, dy);
      c = Int16Array.from(pts);
      this.circles.set(r, c);
    }
    return c;
  }

  clear(): void {
    for (const v of this.visible) v.fill(0);
  }

  reveal(player: number, tx: number, ty: number, r: number): void {
    const vis = this.visible[player];
    const exp = this.explored[player];
    const c = this.circle(r);
    const S = this.size;
    for (let k = 0; k < c.length; k += 2) {
      const x = tx + c[k];
      const y = ty + c[k + 1];
      if (x < 0 || y < 0 || x >= S || y >= S) continue;
      const i = y * S + x;
      vis[i] = 1;
      exp[i] = 1;
    }
  }

  /** Packed 0/1/2 view for the renderer. */
  pack(player: number, out: Uint8Array): void {
    const vis = this.visible[player];
    const exp = this.explored[player];
    for (let i = 0; i < out.length; i++) out[i] = vis[i] ? FOG_VISIBLE : exp[i] ? FOG_EXPLORED : FOG_UNEXPLORED;
  }

  isVisible(player: number, tx: number, ty: number): boolean {
    return this.visible[player][ty * this.size + tx] === 1;
  }
}
