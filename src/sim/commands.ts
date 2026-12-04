// Every player and AI action enters the sim as a command. In solo play the
// queue is local; in multiplayer the same commands travel over lockstep.
export type Command =
  | { type: 'move'; ids: number[]; x: number; y: number; queue?: boolean }
  | { type: 'stop'; ids: number[] };

export interface StampedCommand {
  tick: number;
  player: number;
  cmd: Command;
}
