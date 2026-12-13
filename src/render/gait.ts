/** Pose indices match the rows baked from each character rig. */
export const enum Pose { Idle, Walk, Attack, Work, Run }

/** Only the interpolated view owns these values. The game never reads them back. */
export interface MotionState {
  pose?: Pose;
  pace?: number;
  cycle?: number;
  phase?: number;
  fromPose?: Pose;
  fromPhase?: number;
  changeAt?: number;
}

/** Drive footfalls from distance, easing into the faster gait without switching on every short tick. */
export function gait(state: MotionState, mounted: boolean, moving: boolean, distance: number,
  speed: number, dt: number, attacking: boolean, working: boolean) {
  const pace = moving ? (state.pace ?? 0) + (speed - (state.pace ?? 0)) * (1 - Math.exp(-dt * .011)) : 0;
  state.pace = pace;
  if (attacking) return Pose.Attack;
  if (!moving) return working ? Pose.Work : Pose.Idle;
  const fast = pace > (mounted ? 3.15 : 2.07) * (state.pose === Pose.Run ? .8 : 1);
  const stride = mounted ? fast ? 2.68 : 1.52 : fast ? 1.46 : .91;
  state.cycle = ((state.cycle ?? 0) + Math.min(distance, stride * .5) / stride) % 1;
  return fast ? Pose.Run : Pose.Walk;
}

/** Hold the last displayed sample briefly while the incoming clip starts playing. */
export function transition(state: MotionState, pose: Pose, phase: number, now: number) {
  if (pose !== state.pose) {
    state.fromPose = state.pose;
    state.fromPhase = state.phase;
    state.pose = pose;
    state.changeAt = now;
  }
  state.phase = phase;
  if (state.fromPose === undefined) return 0;
  const duration = pose === Pose.Attack ? 72 : 138;
  const t = Math.min(1, Math.max(0, (now - (state.changeAt ?? now)) / duration));
  if (t === 1) state.fromPose = undefined;
  return 1 - t * t * (3 - 2 * t);
}
