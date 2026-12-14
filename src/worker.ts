/// <reference lib="webworker" />
import { CommandQueue, LocalCommandQueue, LockstepQueue, ReplayQueue } from './net/commandQueue';
import { ENTITY_DEFS, EntityKind } from './data/entities';
import { FromWorker, QueueSnap, SNAP_STRIDE, ToWorker } from './protocol';
import { GameSetup, SimEvent, TICK_HZ, World } from './sim/world';
import { StampedCommand } from './sim/commands';

declare const self: DedicatedWorkerGlobalScope;

let world: World | null = null;
let localPlayer = 0;
let queue: CommandQueue = new LocalCommandQueue();
/** Multiplayer: steps follow the server's turns, not the clock. */
let online = false;
/** Ticks between state hashes sent to the server (one a second). */
const HASH_EVERY = TICK_HZ;
let speed = 1;
let paused = false;
let timer: ReturnType<typeof setInterval> | null = null;
let acc = 0;
let fogDirty = true;
let territoryVersion = -1;
let pendingEvents: SimEvent[] = [];
/** Every command applied, for saving (replayed on load). */
let log: StampedCommand[] = [];
let replay: { tick: number; hash: number } | null = null;
let setupUsed: GameSetup | null = null;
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
    if (!e.alive[i] || e.hidden[i]) continue;
    const o = n * SNAP_STRIDE;
    buf[o] = i;
    buf[o + 1] = e.kind[i];
    buf[o + 2] = e.owner[i];
    buf[o + 3] = e.x[i];
    buf[o + 4] = e.y[i];
    buf[o + 5] = e.hp[i];
    const def = ENTITY_DEFS[e.kind[i]];
    buf[o + 6] = def.air && def.fuel
      ? Math.floor((e.fuel[i] * 1000) / (def.fuel * TICK_HZ))
      : e.built[i] ? 1000 : Math.min(999, Math.floor((e.progress[i] * 1000) / w.buildNeed(e.kind[i])));
    buf[o + 7] = e.task[i] | (e.working[i] << 2) | (e.attacking[i] << 3) | (e.landed[i] << 4);
    buf[o + 9] = w.maxHp(i);
    buf[o + 10] = w.assimilating.get(i) ?? 0;
    buf[o + 11] = e.gen[i];
    buf[o + 8] = e.kind[i] === EntityKind.MissileSilo ? (w.nukes.get(i) ?? 0) | ((w.rockets.get(i) ?? 0) << 8) : def.building ? e.workers[i] : def.capacity ? (w.cargo.get(i)?.length ?? 0) : e.attacking[i] ? e.attackTarget[i] : e.target[i];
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
  let territory: Int8Array | undefined;
  if (w.territory.version !== territoryVersion) {
    territory = w.territory.owner.slice();
    territoryVersion = w.territory.version;
    transfer.push(territory.buffer);
  }
  const queues: QueueSnap[] = [];
  for (let i = 0; i < e.count; i++) {
    if (!e.alive[i] || e.owner[i] !== localPlayer || !ENTITY_DEFS[e.kind[i]].building) continue;
    const q = w.trainQueues.get(i) ?? [];
    if (!q.length && !e.hasRally[i]) continue;
    queues.push({
      building: i,
      kinds: [...q],
      progress: q.length ? Math.floor((e.trainProgress[i] * 1000) / (w.itemTime(q[0]) * TICK_HZ)) : 0,
      rally: e.hasRally[i] ? [e.rallyX[i], e.rallyY[i]] : null,
    });
  }
  post(
    {
      t: 'snap',
      fog,
      territory,
      queues,
      events: pendingEvents,
      doomsday: w.doomsday,
      doomsdayLimit: w.doomsdayLimit(),
      cities: [...w.cityNames],
      stepMs,
      ruins: [...w.ruinsTaken],
      prices: [...w.prices],
      tick: w.tick,
      hash: w.tick % TICK_HZ === 0 ? w.hash() : 0,
      ents: buf,
      count: n,
      animals: w.wild.pack(),
      players: w.players.map((p) => ({
        res: { ...p.res },
        rates: { ...p.rates },
        rawRates: { ...p.rawRates },
        caps: { ...p.caps },
        cityLimit: p.cityLimit,
        age: p.age,
        techs: [...p.techs],
        levels: { ...p.levels },
        tiers: { ...p.tiers },
        researching: [...w.researching(p.id)],
        pop: w.population(p.id),
        defeated: p.defeated,
        offers: p.offers, sites: p.sites, held: p.held,
        stats: { ...p.stats },
        score: w.score(p.id),
        popCap: w.popCap(p.id),
        missileCost: { rocket: w.itemCost(p.id, EntityKind.Rocket), nuke: w.itemCost(p.id, EntityKind.Nuke) },
        embargo: w.embargoed(p.id) ? Math.ceil((p.embargoUntil - w.tick) / TICK_HZ) : 0,
        capitalLost: w.capitalLost[p.id] ? Math.max(0, Math.ceil((w.capitalLost[p.id]!.until - w.tick) / TICK_HZ)) : 0,
      })),
    },
    transfer,
  );
  pendingEvents = [];
}

let stepMs = 0;

let catchingUp = false;
let lastCatchupPost = 0;

/**
 * Multiplayer: run every tick whose turn has arrived and report hashes. When
 * far behind (rejoining, repairing), run as many ticks as fit in 35 ms per
 * pass, without drawing every step.
 */
function onlineLoop() {
  const q = queue as LockstepQueue;
  const behind = q.latest - world!.tick;
  const fast = behind > 30;
  const until = performance.now() + 35;
  let steps = 0;
  while (world!.winnerTeam === -1 && (fast ? performance.now() < until : steps < 3)) {
    const cmds = q.take(world!.tick + 1);
    if (!cmds) break;
    for (const cmd of cmds) log.push(cmd);
    const t0 = performance.now();
    world!.step(cmds);
    stepMs = stepMs * 0.9 + (performance.now() - t0) * 0.1;
    // Skip past effects during catch-up, but keep a defeat or the final result.
    if (fast) world!.events = world!.events.filter(e => e.t === 'victory' || e.t === 'armageddon' || e.t === 'defeat');
    for (const ev of world!.events) pendingEvents.push(ev);
    world!.events = [];
    if (world!.tick % HASH_EVERY === 0) post({ t: 'hash', tick: world!.tick, hash: world!.hash() });
    steps++;
  }
  const left = world!.winnerTeam === -1 ? q.latest - world!.tick : 0;
  const now = performance.now();
  if (left > 30) {
    catchingUp = true;
    if (now - lastCatchupPost > 250) { lastCatchupPost = now; post({ t: 'catchup', behind: left }); snapshot(); }
  } else {
    if (catchingUp) { catchingUp = false; post({ t: 'catchup', behind: 0 }); }
    if (steps > 0) snapshot();
  }
}

function loop() {
  if (online) { onlineLoop(); return; }
  if (paused && replay) { last = performance.now(); return; }
  if (replay && (world!.tick >= replay.tick || world!.winnerTeam !== -1)) {
    if (timer) clearInterval(timer);
    post({ t: 'replayEnd', matched: world!.tick === replay.tick && world!.hash() === replay.hash });
    return;
  }
  if (world!.winnerTeam !== -1) return;
  const now = performance.now();
  acc += (now - last) * speed;
  last = now;
  if (paused) { acc = 0; return; }
  const dt = 1000 / TICK_HZ;
  let steps = 0;
  while (acc >= dt && steps < 5 && world!.winnerTeam === -1 && (!replay || world!.tick < replay.tick)) {
    const cmds = queue.take(world!.tick + 1) ?? [];
    if (!replay) for (const c of cmds) log.push({ tick: world!.tick + 1, player: c.player, cmd: c.cmd });
    const t0 = performance.now();
    world!.step(cmds);
    // Smoothed cost of one simulation tick (shown with the FPS counter).
    stepMs = stepMs * 0.9 + (performance.now() - t0) * 0.1;
    for (const ev of world!.events) pendingEvents.push(ev);
    world!.events = [];
    acc -= dt;
    steps++;
  }
  if (steps === 5) acc = 0; // fell behind; drop time instead of spiralling
  if (steps > 0) snapshot();
}

self.onmessage = (ev: MessageEvent<ToWorker>) => {
  const msg = ev.data;
  switch (msg.t) {
    case 'save': {
      if (!world || !setupUsed || replay || (online && world.winnerTeam === -1)) break;
      // Replays need the seats and commands, never the players' display names.
      const setup = online ? { ...setupUsed, players: setupUsed.players.map((p, i) => ({
        ...p, name: (p.ai ? 'Computer ' : 'Player ') + (i + 1),
      })) } : setupUsed;
      post({ t: 'saved', mode: msg.mode, data: { version: 1, setup, localPlayer, tick: world.tick, hash: world.hash(), log: [...log] } });
      break;
    }
    case 'load': {
      // A playable save catches up immediately. A viewer consumes the same log at game speed.
      const d = msg.data;
      world = new World(d.setup);
      setupUsed = d.setup;
      localPlayer = d.localPlayer;
      paused = !!msg.watch;
      replay = msg.watch ? { tick: d.tick, hash: d.hash } : null;
      log = replay ? [] : [...d.log];
      const playback = new ReplayQueue(d.log);
      queue = replay ? playback : new LocalCommandQueue();
      while (!replay && world.tick < d.tick && world.winnerTeam === -1) {
        world.step(playback.take(world.tick + 1));
        world.events = [];
        if (world.tick % 1500 === 0) post({ t: 'loading', done: world.tick, total: d.tick });
      }
      if (!replay && world.hash() !== d.hash) post({ t: 'replayMismatch' });
      territoryVersion = -1;
      pendingEvents = [];
      post({ t: 'ready', map: world.map, players: d.setup.players });
      snapshot();
      last = performance.now();
      if (timer) clearInterval(timer);
      timer = setInterval(loop, 1000 / (TICK_HZ * 2));
      break;
    }
    case 'init': {
      world = new World(msg.setup);
      online = !!msg.online;
      queue = online ? new LockstepQueue(msg.setup.players.length, msg.setup.observerSlot) : new LocalCommandQueue();
      setupUsed = msg.setup;
      log = [];
      territoryVersion = -1;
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
      if (world && !online && !replay) queue.submit(localPlayer, msg.cmd, world.tick);
      break;
    case 'turn':
      if (online && world?.winnerTeam === -1) (queue as LockstepQueue).receive(msg.tick, msg.cmds);
      break;
    case 'resume': {
      if (!online || !setupUsed) break;
      if (msg.rebuild) {
        // Start again from the first tick; the map and the scene stay as they are.
        world = new World(setupUsed);
        queue = new LockstepQueue(setupUsed.players.length, setupUsed.observerSlot);
        log = [];
        territoryVersion = -1;
        fogDirty = true;
        pendingEvents = [];
      }
      (queue as LockstepQueue).receiveRange(msg.from, msg.tick, msg.turns);
      // Report when caught up, even if it takes a single pass.
      catchingUp = true;
      break;
    }
    case 'speed':
      speed = msg.mult;
      break;
    case 'pause':
      paused = msg.paused;
      break;
  }
};
