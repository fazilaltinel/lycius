import { Command, StampedCommand } from '../sim/commands';

/**
 * Where the sim gets its commands for each tick. Solo play uses the local
 * queue; multiplayer will plug in a lockstep queue with the same interface.
 */
export interface CommandQueue {
  submit(player: number, cmd: Command, currentTick: number): void;
  /** Commands for this tick, sorted deterministically. Returns null if the tick is not ready yet (lockstep waits). */
  take(tick: number): StampedCommand[] | null;
}

export class LocalCommandQueue implements CommandQueue {
  private pending: StampedCommand[] = [];
  private seq = 0;
  private order = new WeakMap<StampedCommand, number>();

  submit(player: number, cmd: Command, currentTick: number): void {
    const sc: StampedCommand = { tick: currentTick + 1, player, cmd };
    this.order.set(sc, this.seq++);
    this.pending.push(sc);
  }

  take(tick: number): StampedCommand[] {
    const now: StampedCommand[] = [];
    const later: StampedCommand[] = [];
    for (const c of this.pending) (c.tick <= tick ? now : later).push(c);
    this.pending = later;
    now.sort((a, b) => a.player - b.player || this.order.get(a)! - this.order.get(b)!);
    return now;
  }
}
