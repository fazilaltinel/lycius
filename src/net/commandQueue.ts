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

/**
 * Multiplayer (lockstep): the server sends every player the same numbered turns.
 * A tick can only run once its turn has arrived; until then `take` returns null
 * and the game waits. Every machine applies the same commands in the same order.
 */
export class LockstepQueue implements CommandQueue {
  private turns = new Map<number, StampedCommand[]>();
  /** Highest tick received. */
  latest = 0;

  constructor(private players: number) {}

  /** Local commands go to the server, not here. */
  submit(): void {}

  /** A turn from the server. Commands from unknown players or without a type are dropped (the same way on every machine). */
  receive(tick: number, cmds: [number, Command][]) {
    const list: StampedCommand[] = [];
    for (const [player, cmd] of cmds) {
      if (!Number.isInteger(player) || player < 0 || player >= this.players) continue;
      if (!cmd || typeof cmd !== 'object' || typeof (cmd as { type?: unknown }).type !== 'string') continue;
      list.push({ tick, player, cmd });
    }
    this.turns.set(tick, list);
    if (tick > this.latest) this.latest = tick;
  }

  /** Turns after `from` up to `tick`; ticks not listed had no commands. */
  receiveRange(from: number, tick: number, turns: [number, [number, Command][]][]) {
    const byTick = new Map(turns);
    for (let t = from + 1; t <= tick; t++) if (!this.turns.has(t)) this.receive(t, byTick.get(t) ?? []);
  }

  take(tick: number): StampedCommand[] | null {
    const t = this.turns.get(tick);
    if (!t) return null;
    this.turns.delete(tick);
    return t;
  }
}
