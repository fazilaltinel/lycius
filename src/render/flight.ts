import { MathUtils } from 'three';
import { ENTITY_DEFS } from '../data/entities';
import type { RenderEnt } from './entities';

const { smoothstep, lerp, clamp } = MathUtils;
const TAU = Math.PI * 2;

/** The runway runs east-west along the front of the three-tile lot. */
export const RUNWAY_Z = 1.16;

/** Raise the paved lot above road edges and oil decals, including the parked wheels and rings. */
export const APRON_RISE = .104;

/** Visual state only. Aircraft can already be airborne when a snapshot first reveals them. */
export interface FlightState {
  flight?: number;
  orbit?: number;
  rotor?: number;
  pitch?: number;
  bank?: number;
  throttle?: number;
  gear?: number;
  airScale?: number;
  approachX?: number;
  approachZ?: number;
  runwayDir?: number;
  emissionAt?: number;
  spreadX?: number;
  spreadZ?: number;
  driftX?: number;
  driftZ?: number;
}

/** Aircraft lack ground separation. Nudge crowded wingmates apart visually, with bounded
 * work per snapshot and a small maximum offset so hits stay close to the actual aircraft. */
export function spaceFlights(planes: RenderEnt[]) {
  for (const e of planes) e.spreadX = e.spreadZ = 0;
  for (let i = 0; i < planes.length; i++) {
    const a = planes[i];
    for (let j = i + 1; j < planes.length && j <= i + 16; j++) {
      const b = planes[j];
      if (a.owner !== b.owner) continue;
      let dx = a.x - b.x, dz = a.z - b.z;
      const d = Math.hypot(dx,dz);
      if (d > 1.86) continue;
      if (d < .001) {
        const bearing = a.id * 2.4 + b.id;
        dx = Math.cos(bearing);
        dz = Math.sin(bearing);
      }
      const push = (1.86 - d) * .52 / (d < .001 ? 1 : d);
      a.spreadX! += dx * push; a.spreadZ! += dz * push;
      b.spreadX! -= dx * push; b.spreadZ! -= dz * push;
    }
    const scale = Math.max(1, Math.hypot(a.spreadX!, a.spreadZ!) / .91);
    a.spreadX! /= scale; a.spreadZ! /= scale;
  }
}

function angle(a: number, b: number) {
  return Math.atan2(Math.sin(b - a), Math.cos(b - a));
}

/** Blend the last visible approach into the runway and the departure back onto the live track.
 * Never write to the snapshot coordinates or to the ground interpolation used by the minimap. */
export function updateFlight(e: RenderEnt, now: number, dt: number, ground: number, runway: number) {
  const def = ENTITY_DEFS[e.kind], heli = !!def.heli;
  const base = e.apron;
  const target = e.landed ? 0 : 1;
  const previous = e.flight ?? target;
  const arriving = e.landed && previous === 1;
  if (arriving || (!e.landed && previous === 0)) {
    e.approachX = e.airX ?? e.rx;
    e.approachZ = e.airZ ?? e.rz;
    e.runwayDir = Math.sin(arriving ? e.facing ?? e.heading : e.heading) > 0 ? -1 : 1;
  }
  const dir = e.runwayDir ?? 1;
  // Stagger the runway roll for groups without queuing the simulation behind the animation.
  const stagger = (e.id % 5) * 43;
  const u = e.flight = clamp(previous + (e.landed ? -dt / (1020 + stagger) : dt / (730 + stagger)), 0, 1);
  const lift = smoothstep(u, .41, 1);
  const ease = 1 - Math.exp(-dt * .006);
  const moving = Math.abs(e.x - e.px) + Math.abs(e.z - e.pz) > .001;
  const circling = !heli && !moving && !e.landed;
  const orbit = e.orbit = lerp(e.orbit ?? +circling, +circling, ease);
  const power = e.landed ? smoothstep(u, .02, .6) : moving ? 1 : .68;
  const throttle = e.throttle = lerp(e.throttle ?? target, power, ease);
  const time = now * .001;
  const t = time * (1 + def.speed * .081) + e.id * 2.4;
  const phase = time * 1.86 + e.id;
  // Offset neighbouring flight levels and stagger the wings of a moving group.
  const slot = (e.id % 3) - 1;
  e.driftX = lerp(e.driftX ?? 0, e.spreadX ?? 0, ease);
  e.driftZ = lerp(e.driftZ ?? 0, e.spreadZ ?? 0, ease);
  const radius = (1.46 + .13 * slot) * orbit;
  let x = e.rx + Math.cos(t) * radius + e.driftX;
  let z = e.rz + Math.sin(t) * radius + e.driftZ;
  let heading = circling ? Math.PI - t : e.heading;
  if (heli) {
    x += .075 * Math.cos(phase);
    z += .082 * Math.sin(phase * .83);
  }
  if (base && u < 1) {
    const taxi = smoothstep(u, 0, .24);
    const roll = clamp((u - .24) / .26, 0, 1);
    const travel = e.landed ? 1 - roll * roll : roll * roll;
    const lane = ((e.id % 3) - 1) * .064;
    const stripX = base.x + dir * (travel * 2 - 1) * 1.04;
    const stripZ = base.z + RUNWAY_Z + lane;

    const rampX = lerp(e.parkX!, stripX, taxi);
    const rampZ = lerp(e.parkZ!, stripZ, smoothstep(u, 0, .18));
    const airborne = smoothstep(u, .47, 1);
    x = lerp(rampX, e.landed ? e.approachX ?? x : x, airborne);
    z = lerp(rampZ, e.landed ? e.approachZ ?? z : z, airborne);
    const along = -dir * Math.PI * .5;
    const taxiHeading = dir * (e.landed ? .34 : .7) * Math.PI;
    const ramp = lerp(0, taxiHeading, smoothstep(u, 0, .1));
    const aim = ramp + angle(ramp, along) * smoothstep(u, .14, .28);
    heading = aim + angle(aim, e.landed ? e.facing ?? along : heading) * airborne;
  }
  const last = e.facing ?? heading;
  const turn = angle(last, heading);
  e.facing = last + turn * (1 - Math.exp(-dt * (u < 1 || circling ? .021 : .012)));
  const bank = circling ? -.34 : clamp(turn * .51, -.62, .62);
  e.bank = lerp(e.bank ?? bank, bank * lift, ease) * smoothstep(u, .42, .55);
  const pitch = (e.landed ? -.19 : .24) * Math.sin(Math.PI * lift);
  const wobble = heli ? .023 * Math.sin(phase * 1.3) - (moving ? .135 : 0) : .014 * Math.cos(phase);
  e.pitch = lerp(e.pitch ?? 0, pitch + wobble * lift, 1 - Math.exp(-.012 * dt));
  e.gear = 1 - smoothstep(u, .55, .83);
  e.airScale = lerp(e.parkScale ?? .5, 1, lift);
  const height = heli ? 2.6 + .091 * Math.sin(phase) : 4.6 + slot * .126 + .049 * Math.sin(phase);
  e.airX = x; e.airZ = z;
  const deck = runway + (base ? APRON_RISE : 0) + .039;
  e.airY = lerp(deck + (heli ? .006 : .093) * e.airScale, ground + height, lift);
  e.rotor = ((e.rotor ?? e.id) + dt * throttle * (heli ? .021 : .031)) % TAU;
  if (u === 1 && !e.landed) e.apron = undefined;
}
