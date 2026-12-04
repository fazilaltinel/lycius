import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './ui/theme.css';

import { ENTITY_DEFS, EntityKind } from './data/entities';
import { ResourceId } from './data/resources';
import { FromWorker, ToWorker } from './protocol';
import { GameScene } from './render/scene';
import { FP } from './sim/fixed';
import { GameSetup, TICK_HZ } from './sim/world';
import { CommandButton, Hud } from './ui/hud';
import { Minimap } from './ui/minimap';
import { RenderEnt } from './render/entities';

const LOCAL = 0;

// Quick skirmish until the lobby exists (milestone 6): you vs 3 AI, deathmatch.
const params = new URLSearchParams(location.search);
const setup: GameSetup = {
  seed: Number(params.get('seed') ?? 1 + Math.floor(Math.random() * 1e9)),
  mapSize: (params.get('size') as GameSetup['mapSize']) ?? 'medium',
  mapType: (params.get('map') as GameSetup['mapType']) ?? 'continental',
  startResources: 'deathmatch',
  devUnits: Number(params.get('units') ?? 0),
  players: [
    { nation: 'aurelia', color: 0, team: 1, ai: false },
    { nation: 'ironmark', color: 1, team: 2, ai: true },
    { nation: 'varka', color: 2, team: 3, ai: true },
    { nation: 'thessara', color: 3, team: 4, ai: true },
  ],
};

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const send = (m: ToWorker) => worker.postMessage(m);

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui')!;

let scene: GameScene | null = null;
let hud: Hud | null = null;
let minimap: Minimap | null = null;
let lastTick = 0;
let lastHash = 0;
let armed: string | null = null;
let firstFog = true;
const reveal = params.get('reveal') === '1';
const groups = new Map<number, number[]>();
let lastGroupKey = { n: -1, t: 0 };

worker.onmessage = (ev: MessageEvent<FromWorker>) => {
  const m = ev.data;
  if (m.t === 'ready') start(m);
  else if (m.t === 'snap' && scene && hud) {
    scene.entities.applySnapshot(m.ents, m.count, performance.now());
    if (m.fog && !reveal) {
      scene.fog.setState(m.fog, firstFog);
      minimap!.setFog(m.fog);
      firstFog = false;
    }
    lastTick = m.tick;
    if (m.hash) lastHash = m.hash;
    const me = m.players[LOCAL];
    const visible: ResourceId[] = ['food', 'timber', 'metal', 'wealth', 'knowledge'];
    if (me.age >= 5) visible.push('oil');
    hud.setResources(me.res, visible);
    hud.setAge(me.age);
    hud.setClock(m.tick / TICK_HZ);
  }
};

function start(m: Extract<FromWorker, { t: 'ready' }>) {
  scene = new GameScene(canvas, m.map);
  hud = new Hud(uiRoot);
  const home = m.map.starts[LOCAL];
  scene.camera.lookAt(home.x + 0.5, home.y + 6);
  minimap = new Minimap(hud.minimapHost, m.map, {
    jump: (x, z) => scene!.camera.lookAt(x, z),
    order: (x, z) => orderMove(x, z, false),
  });
  if (reveal) { scene.fog.enabled = false; minimap.setFog(null); }
  scene.entities.localPlayer = LOCAL;
  hud.onCommand = runCommand;
  hud.onMenu = () => hud!.feed('Menu arrives with the lobby (milestone 6).');
  setupInput();
  refreshCommands();
  hud.feed(`${m.map.type[0].toUpperCase()}${m.map.type.slice(1)} map · seed ${m.map.seed}`);
  hud.feed('Deathmatch: race through the ages and destroy every rival city.', 'warn');
  requestAnimationFrame(frame);
}

function selectedEnts(): RenderEnt[] {
  const out: RenderEnt[] = [];
  for (const id of scene!.entities.selected) {
    const e = scene!.entities.ents.get(id);
    if (e) out.push(e);
  }
  return out;
}

function selectedUnits(): RenderEnt[] {
  return selectedEnts().filter((e) => e.owner === LOCAL && !ENTITY_DEFS[e.kind].building);
}

function refreshCommands() {
  const sel = selectedEnts();
  const units = sel.filter((e) => e.owner === LOCAL && !ENTITY_DEFS[e.kind].building);
  const buttons: CommandButton[] = [];
  if (units.length) {
    buttons.push(
      { id: 'move', key: 'Q', icon: 'move', title: 'Move', desc: 'Move to a location. Right-click on the ground does the same.', enabled: true },
      { id: 'attack', key: 'W', icon: 'attack', title: 'Attack move', desc: 'Move and engage enemies on the way.', enabled: false },
      { id: 'patrol', key: 'E', icon: 'patrol', title: 'Patrol', desc: 'Walk between two points and engage enemies.', enabled: false },
      { id: 'garrison', key: 'R', icon: 'garrison', title: 'Garrison', desc: 'Enter a building for protection.', enabled: false },
      { id: 'stop', key: 'S', icon: 'stop', title: 'Stop', desc: 'Halt all current orders.', enabled: true },
    );
    if (units.some((u) => u.kind === EntityKind.Citizen)) {
      buttons.push({ id: 'build', key: 'B', icon: 'build', title: 'Build', desc: 'Construct farms, camps, mines and military buildings.', enabled: false });
    }
  } else if (sel.length === 1 && sel[0].kind === EntityKind.City && sel[0].owner === LOCAL) {
    buttons.push({ id: 'train-citizen', key: 'Q', icon: 'citizen', title: 'Train citizen', desc: 'Food 50. Builds and gathers.', enabled: false });
  }
  hud!.setCommands(buttons, armed ?? undefined);
}

function runCommand(id: string) {
  const ids = selectedUnits().map((e) => e.id);
  if (id === 'stop') {
    send({ t: 'cmd', cmd: { type: 'stop', ids } });
  } else if (id === 'move') {
    armed = 'move';
    canvas.style.cursor = 'crosshair';
    refreshCommands();
  }
}

function disarm() {
  armed = null;
  canvas.style.cursor = '';
  refreshCommands();
}

function orderMove(x: number, z: number, queue: boolean) {
  const ids = selectedUnits().map((e) => e.id);
  if (!ids.length) return;
  send({ t: 'cmd', cmd: { type: 'move', ids, x: Math.round(x * FP), y: Math.round(z * FP), queue } });
  scene!.markers.spawn(x, scene!.groundY(x, z), z, queue ? '#f9e2af' : '#a6e3a1');
}

/** Select every unit of the given kind that is on screen (double-click / Ctrl+click). */
function selectSameKindOnScreen(kind: number, owner: number, add: boolean) {
  const s = scene!;
  if (!add) s.entities.selected.clear();
  for (const ent of s.entities.ents.values()) {
    if (ent.kind !== kind || ent.owner !== owner || !ent.seen) continue;
    const p = s.toScreen(ent.rx, s.groundY(ent.rx, ent.rz), ent.rz);
    if (p.visible && p.x >= 0 && p.x <= window.innerWidth && p.y >= 34 && p.y <= window.innerHeight - 164) s.entities.selected.add(ent.id);
  }
}

function centerOnSelection() {
  const sel = selectedEnts();
  if (!sel.length) return;
  let x = 0, z = 0;
  for (const e of sel) { x += e.rx; z += e.rz; }
  scene!.camera.lookAt(x / sel.length, z / sel.length + 4);
}

function handleGroupKey(n: number, ctrl: boolean, shift: boolean) {
  const sel = scene!.entities.selected;
  if (ctrl) {
    groups.set(n, [...sel]);
    hud!.feed(`Group ${n} set · ${sel.size} selected`);
    return;
  }
  if (shift) {
    const g = new Set([...(groups.get(n) ?? []), ...sel]);
    groups.set(n, [...g]);
    return;
  }
  const ids = (groups.get(n) ?? []).filter((id) => scene!.entities.ents.has(id));
  groups.set(n, ids);
  sel.clear();
  ids.forEach((id) => sel.add(id));
  const now = performance.now();
  if (lastGroupKey.n === n && now - lastGroupKey.t < 350) centerOnSelection();
  lastGroupKey = { n, t: now };
  refreshCommands();
}

function selectNextIdle() {
  const s = scene!;
  const idle = [...s.entities.ents.values()].filter(
    (e) => e.owner === LOCAL && e.kind === EntityKind.Citizen && e.x === e.px && e.z === e.pz,
  );
  if (!idle.length) { hud!.feed('No idle citizens'); return; }
  idleCursor = (idleCursor + 1) % idle.length;
  const e = idle[idleCursor];
  s.entities.selected.clear();
  s.entities.selected.add(e.id);
  s.camera.lookAt(e.rx, e.rz + 4);
  refreshCommands();
}
let idleCursor = -1;

function setupInput() {
  const s = scene!;
  let down: { x: number; y: number } | null = null;
  let lastClick = { id: -1, t: 0 };
  const box = hud!.selbox;

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    if (e.button === 0) {
      if (armed === 'move') {
        const p = s.pickGround(e.clientX, e.clientY);
        if (p) orderMove(p.x, p.z, e.shiftKey);
        if (!e.shiftKey) disarm();
        return;
      }
      down = { x: e.clientX, y: e.clientY };
    } else if (e.button === 2) {
      if (armed) return disarm();
      const p = s.pickGround(e.clientX, e.clientY);
      if (p) orderMove(p.x, p.z, e.shiftKey);
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (!down) return;
    const x0 = Math.min(down.x, e.clientX), y0 = Math.min(down.y, e.clientY);
    const w = Math.abs(e.clientX - down.x), h = Math.abs(e.clientY - down.y);
    if (w + h < 6) return;
    Object.assign(box.style, { display: 'block', left: `${x0}px`, top: `${y0}px`, width: `${w}px`, height: `${h}px` });
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 0 || !down) return;
    const x0 = Math.min(down.x, e.clientX), x1 = Math.max(down.x, e.clientX);
    const y0 = Math.min(down.y, e.clientY), y1 = Math.max(down.y, e.clientY);
    const isBox = x1 - x0 + (y1 - y0) >= 6;
    down = null;
    box.style.display = 'none';
    const sel = s.entities.selected;
    if (!e.shiftKey) sel.clear();
    if (isBox) {
      // Box selects your own units; buildings only if no units are inside.
      const hits: RenderEnt[] = [];
      for (const ent of s.entities.ents.values()) {
        if (ent.owner !== LOCAL) continue;
        const p = s.toScreen(ent.rx, s.groundY(ent.rx, ent.rz) + 0.4, ent.rz);
        if (p.visible && p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) hits.push(ent);
      }
      const units = hits.filter((h) => !ENTITY_DEFS[h.kind].building);
      (units.length ? units : hits).forEach((h) => sel.add(h.id));
    } else {
      const hit = pickEntity(e.clientX, e.clientY);
      const now = performance.now();
      const dbl = hit && lastClick.id === hit.id && now - lastClick.t < 320;
      lastClick = { id: hit ? hit.id : -1, t: now };
      if (hit && (dbl || e.ctrlKey || e.metaKey) && !ENTITY_DEFS[hit.kind].building) {
        selectSameKindOnScreen(hit.kind, hit.owner, e.shiftKey);
      } else if (hit) {
        if (e.shiftKey && sel.has(hit.id)) sel.delete(hit.id);
        else sel.add(hit.id);
      }
    }
    refreshCommands();
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key === 'Escape') { disarm(); s.entities.selected.clear(); refreshCommands(); return; }
    if (/^Digit[1-9]$/.test(e.code)) {
      e.preventDefault();
      handleGroupKey(Number(e.code.slice(5)), e.ctrlKey || e.metaKey, e.shiftKey);
      return;
    }
    if (e.key === '.') { selectNextIdle(); return; }
    if (e.key === ' ') { e.preventDefault(); centerOnSelection(); return; }
    if (e.key === 'Home') {
      const st = s.map.starts[LOCAL];
      s.camera.lookAt(st.x + 0.5, st.y + 6);
      return;
    }
    if (e.key === 'F10') { e.preventDefault(); hud!.onMenu(); return; }
    if (hud!.handleKey(e.key)) e.preventDefault();
  });
}

function pickEntity(cx: number, cy: number): RenderEnt | null {
  const s = scene!;
  let best: RenderEnt | null = null;
  let bestD = Infinity;
  for (const ent of s.entities.ents.values()) {
    if (!ent.seen) continue;
    const big = ENTITY_DEFS[ent.kind].building;
    const p = s.toScreen(ent.rx, s.groundY(ent.rx, ent.rz) + (big ? 1 : 0.4), ent.rz);
    if (!p.visible) continue;
    const d = Math.hypot(p.x - cx, p.y - cy);
    const r = big ? 60 : 18;
    if (d < r && d < bestD) { best = ent; bestD = d; }
  }
  return best;
}

let prevFrame = performance.now();
let fpsAcc = 0, fpsFrames = 0, fps = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - prevFrame) / 1000);
  prevFrame = now;
  const s = scene!;
  s.render(dt, now, 1000 / TICK_HZ);

  const sel = selectedEnts();
  hud!.setSelection(sel);
  let pop = 0;
  for (const e of s.entities.ents.values()) if (e.owner === LOCAL && !ENTITY_DEFS[e.kind].building) pop++;
  hud!.setPopulation(pop);

  // Camera footprint on the minimap (area above the bottom HUD).
  const hudH = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--bottom-h")) || 164;
  const corners = [
    [0, 34], [window.innerWidth, 34], [window.innerWidth, window.innerHeight - hudH], [0, window.innerHeight - hudH],
  ].map(([x, y]) => s.pickGround(x, y));
  const view = corners.every(Boolean) ? corners.map((p) => ({ x: p!.x, y: p!.z })) : null;
  minimap!.draw(s.entities.ents.values(), view);

  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  hud!.debug.textContent = `${fps} fps · tick ${lastTick} · hash ${lastHash.toString(16).padStart(8, '0')}`;
  requestAnimationFrame(frame);
}

send({ t: 'init', setup, localPlayer: LOCAL });
