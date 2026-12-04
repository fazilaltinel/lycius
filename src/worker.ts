/// <reference lib="webworker" />
import { LocalCommandQueue } from './net/commandQueue';
import { FromWorker, SNAP_STRIDE, ToWorker } from './protocol';
import { TICK_HZ, World } from './sim/world';

declare const self: DedicatedWorkerGlobalScope;

let world: World | null = null;
let localPlayer = 0;
const queue = new LocalCommandQueue();
let speed = 1;
let paused = false;
let timer: ReturnType<typeof setInterval> | null = null;
let acc = 0;
let fogDirty = true;
let last = 0;

function post(msg: FromWorker, transfer: Transferable[] = []) {
  self.postMessage(msg, transfer);
}

function snapshot() {
  const w = world!;
  const e = w.ents;
  const buf = new Int32Array(e.count * SNAP_STRIDE);
  let n = 0;
  for (let i = 0; i < e.count; i++) {
    if (!e.alive[i]) continue;
    const o = n * SNAP_STRIDE;
    buf[o] = i;
    buf[o + 1] = e.kind[i];
    buf[o + 2] = e.owner[i];
    buf[o + 3] = e.x[i];
    buf[o + 4] = e.y[i];
    buf[o + 5] = e.hp[i];
    n++;
  }
  let fog: Uint8Array | undefined;
  const transfer: Transferable[] = [buf.buffer];
  if (w.tick % 3 === 0 || fogDirty) {
    fog = new Uint8Array(w.map.size * w.map.size);
    w.vis.pack(localPlayer, fog);
    transfer.push(fog.buffer);
    fogDirty = false;
  }
  post(
    {
      t: 'snap',
      fog,
      tick: w.tick,
      hash: w.tick % TICK_HZ === 0 ? w.hash() : 0,
      ents: buf,
      count: n,
      players: w.players.map((p) => ({ res: { ...p.res }, age: p.age })),
    },
    transfer,
  );
}

function loop() {
  const now = performance.now();
  acc += (now - last) * speed;
  last = now;
  if (paused) { acc = 0; return; }
  const dt = 1000 / TICK_HZ;
  let steps = 0;
  while (acc >= dt && steps < 5) {
    const cmds = queue.take(world!.tick + 1) ?? [];
    world!.step(cmds);
    acc -= dt;
    steps++;
  }
  if (steps === 5) acc = 0; // fell behind; drop time instead of spiralling
  if (steps > 0) snapshot();
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  switch (msg.t) {
    case 'init': {
      world = new World(msg.setup);
      localPlayer = msg.localPlayer;
      const m = world.map;
      post({ t: 'ready', map: m, players: msg.setup.players });
      snapshot();
      last = performance.now();
      if (timer) clearInterval(timer);
      timer = setInterval(loop, 1000 / (TICK_HZ * 2));
      break;
    }
    case 'cmd':
      if (world) queue.submit(localPlayer, msg.cmd, world.tick);
      break;
    case 'speed':
      speed = msg.mult;
      break;
    case 'pause':
      paused = msg.paused;
      break;
  }
};
