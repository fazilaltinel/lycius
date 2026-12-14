import '@fontsource/inter/400.css';
import { FX } from './data/palette';
import { AnimalKind, ANIMALS } from './data/animals';
import '@fontsource/inter/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/700.css';
import './ui/theme.css';

import { AIR_DEFENSES, airDefenseFor, canAfford, CITIZEN_BUILDS, ENTITY_DEFS, EntityKind, lineAt, WONDERS } from './data/entities';
import { isMissile, missileBlock, MISSILE_SHIELD, missileSpec } from './data/missiles';
import { LIBRARY_LINES, lineTechId, MAX_LINE_LEVEL, TECH_BASE, techCost, TECHS } from './data/tech';
import { AGES } from './data/ages';
import { RESOURCES, RESOURCE_LABEL, ResourceId } from './data/resources';
import { FromWorker, PlayerSnap, QueueSnap, ToWorker } from './protocol';
import { checkPlacement, footprintRect, PlacementContext, snapBuilding } from './sim/placement';
import { colorOf, setOwnerColors } from './data/players';
import { GameScene } from './render/scene';
import { WATER_Y } from './render/terrain';
import { DepositKind, RARE_INCOME, Terrain } from './data/terrain';
import { BASE_PRICE, sellPrice, TRADE_LOT, TRADE_RESOURCES, TradeResource } from './data/market';
import type { MapData } from './sim/mapgen';
import { FP } from './sim/fixed';
import { GameSetup, SimEvent, TICK_HZ } from './sim/world';
import { CommandButton, Hud, iconFor, missingResources } from './ui/hud';
import type { IconName } from './ui/icons';
import { Minimap } from './ui/minimap';
import { MainMenu } from './ui/menu';
import { CURSORS, CursorKind } from './ui/cursors';
import { sound } from './audio/sound';
import { openSettings, settings } from './ui/settings';
import { listSaves, markGameEnded, pruneSaves, readSave, SaveData, writeSave } from './net/saves';
import { NATIONS, nationOf } from './data/nations';
import { PauseMenu, showEndScreen } from './ui/overlay';
import { Backdrop } from './render/backdrop';
import { weaponOf } from './render/weapons';
import { CityLabels } from './ui/citylabels';
import { rememberMatch } from './ui/profile';
import { Chat } from './ui/chat';
import { BattleReport } from './ui/report';
import { Guide, counterTip } from './ui/guide';
import { TeamsPanel } from './ui/teams';
import { CITY_NAMES } from './data/cities';
import { mapStyle, RANDOM_MAP } from './data/maps';
import type { Command, Formation } from './sim/commands';
import { NetClient } from './net/client';
import { clearSeat, saveSeat, Seat } from './net/seat';
import type { ServerMessage } from './net/protocol';
import { RenderEnt } from './render/entities';
import { loadAssets } from './render/assets';

/** Kenney models load while the menu is up; the game waits for them. */
/** Model download progress, shown in the menu and when a game is started before it is done. */
let assetsDone = 0, assetsTotal = 0, assetsReady = false;
const assetWatchers = new Set<() => void>();
const assetsLoading = loadAssets((done, total) => { assetsDone = done; assetsTotal = total; assetWatchers.forEach((f) => f()); })
  .then(() => { assetsReady = true; assetWatchers.forEach((f) => f()); });

/** A slim progress line in the menu while the game's art downloads. */
function menuLoadBar() {
  const bar = document.createElement('div');
  bar.className = 'asset-load';
  bar.innerHTML = '<span class="al-label">Preparing the world</span><span class="al-track"><i></i></span>';
  document.body.appendChild(bar);
  const update = () => {
    const pct = assetsTotal ? Math.floor((assetsDone / assetsTotal) * 100) : 0;
    bar.querySelector('i')!.style.width = `${pct}%`;
    if (assetsReady) {
      bar.classList.add('done');
      setTimeout(() => bar.remove(), 600);
      assetWatchers.delete(update);
    }
  };
  assetWatchers.add(update);
  update();
}

/** Simulated nation index, or the nation in focus while observing. */
let LOCAL = 0;
/** Multiplayer connection, while playing online. */
let online: NetClient | null = null;

// Dev shortcut: URL parameters (?seed=…, ?army=…) skip the menu and start a game directly.
const params = new URLSearchParams(location.search);
const devStart = ['seed', 'army', 'units', 'map', 'reveal', 'age', 'town', 'players', 'brawl'].some((k) => params.has(k));
const devPlayers = Math.max(2, Math.min(4, Number(params.get('players') ?? 2)));
let setup: GameSetup = {
  seed: Number(params.get('seed') ?? 1 + Math.floor(Math.random() * 1e9)),
  mapSize: (params.get('size') as GameSetup['mapSize']) ?? 'medium',
  mapType: (params.get('map') as GameSetup['mapType']) ?? 'anatolian-plateau',
  startResources: 'deathmatch',
  devUnits: Number(params.get('units') ?? 0),
  devArmy: Number(params.get('army') ?? 0),
  devAge: Number(params.get('age') ?? 0),
  devTown: params.has('town'),
  devBrawl: params.has('brawl'),
  peaceMinutes: Number(params.get('peace') ?? 0) || undefined,
  players: [
    { nation: 'tauria', color: 0, team: 1, ai: false },
    ...(['kutaria', 'lydora', 'hattora'] as const).slice(0, devPlayers - 1).map((nation, i) => ({
      nation, color: [2, 3, 4][i], team: i + 2, ai: params.get('ai') !== '0', difficulty: (params.get('ai') as GameSetup['players'][0]['difficulty']) ?? 'moderate',
    })),
  ],
};

let worker: Worker | null = null;
const send = (m: ToWorker) => {
  if (spectating && (m.t === 'cmd' || m.t === 'save')) return;
  if (online) {
    // Online, orders go to the server, which hands them to every player in the same turn.
    if (m.t === 'cmd') { online.send({ t: 'cmd', cmd: m.cmd as unknown as Record<string, unknown> }); return; }
    // There is no pausing, speeding up or saving in an online game.
    if (m.t === 'speed' || m.t === 'pause' || m.t === 'save') return;
  }
  worker?.postMessage(m);
};

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui')!;

let scene: GameScene | null = null;
let hud: Hud | null = null;
let cityLabels: CityLabels | null = null;
/** City names by entity id, from the sim. */
const cityNames = new Map<number, string>();
const CAPITALS = new Set(Object.values(CITY_NAMES).map((l) => l[0]));
/** Name, capital flag and owning nation of a city (undefined for anything else). */
function cityInfo(id: number) {
  const name = cityNames.get(id);
  const e = scene?.entities.ents.get(id);
  if (!name || !e) return undefined;
  return { name, capital: CAPITALS.has(name), nation: setup.players[e.owner]?.nation ?? 'tauria' };
}
let minimap: Minimap | null = null;
let lastTick = 0;
let lastHash = 0;
let armed: string | null = null;
let firstFog = true;
const reveal = params.get('reveal') === '1';
const groups = new Map<number, number[]>();
let lastAttack: { x: number; z: number } | null = null;
let lastGroupKey = { n: -1, t: 0 };
/** Command card page for citizens. */
let menu: 'root' | 'build' | 'wonders' = 'root';
let doomsday = 0;
let doomsdayLimit = 10;
let lastEmbargo = 0;
/** Building being placed, if any. */
let placing: EntityKind | null = null;
let queues: QueueSnap[] = [];
let me: PlayerSnap | null = null;
let territory: Int8Array | null = null;
const mouse = { x: 0, y: 0 };
const lastBuild = new Map<number, number>();

let pauseMenu: PauseMenu | null = null;
let gameOver = false;
/** Who is on which team, with scores (opened from the top bar's score). */
let teamsPanel: TeamsPanel | null = null;
/** The no-attack period was running at the last snapshot (to announce its end once). */
let peaceWas = false;
let guide: Guide | null = null;
const report = new BattleReport();
let lastPlayers: PlayerSnap[] = [];

let replaying = false;
let observing = false;
let matchChat: Chat | null = null;
let loadingEl: HTMLElement | null = null;
function showLoading(title: string) {
  if (loadingEl) return;
  loadingEl = document.createElement('div');
  loadingEl.className = 'overlay show';
  loadingEl.innerHTML = `<div class="dialog loading"><div class="dialog-title">${title}</div><div class="progress"><i style="width:0%"></i></div></div>`;
  uiRoot.appendChild(loadingEl);
}

function onWorkerMessage(ev: MessageEvent<FromWorker>) {
  const m = ev.data;
  if (m.t === 'loading') {
    if (loadingEl) loadingEl.querySelector('i')!.style.width = `${Math.floor((m.done / m.total) * 100)}%`;
    return;
  }
  if (m.t === 'replayMismatch') { setBanner('This save plays differently with the current rules.'); return; }
  if (m.t === 'saved') { void storeSave(m.data, m.mode); return; }
  if (m.t === 'replayEnd') {
    const text = m.matched ? 'Replay finished' : 'Replay differs from the saved game';
    const result = document.querySelector('.overlay.end .end-sub');
    if (result) result.append(' · ', text);
    else setBanner(text + ' · F10 for menu');
    return;
  }
  if (m.t === 'hash') { online?.send({ t: 'hash', tick: m.tick, hash: m.hash }); return; }
  if (m.t === 'catchup') { setBanner(m.behind > 0 ? `Catching up with the game: ${Math.ceil(m.behind / TICK_HZ)} s of play to go…` : null); return; }
  if (m.t === 'ready') {
    if (assetsReady) { loadingEl?.remove(); loadingEl = null; start(m); }
    else {
      // The world is ready but the art is still downloading: show how far it has come.
      showLoading('Loading the world');
      const update = () => {
        if (loadingEl) loadingEl.querySelector('i')!.style.width = `${assetsTotal ? Math.floor((assetsDone / assetsTotal) * 100) : 0}%`;
      };
      assetWatchers.add(update);
      update();
      void assetsLoading.then(() => { assetWatchers.delete(update); loadingEl?.remove(); loadingEl = null; start(m); });
    }
  }
  else if (m.t === 'snap' && scene && hud) {
    scene.entities.applySnapshot(m.ents, m.count, performance.now());
    scene.animals.apply(m.animals, performance.now());
    if (m.fog && !reveal && !spectating) {
      scene.fog.setState(m.fog, firstFog);
      minimap!.setFog(m.fog);
      firstFog = false;
    }
    lastTick = m.tick;
    simMs = m.stepMs;
    // Autosave every five minutes of game time.
    if (!online && m.tick > 0 && m.tick % 3000 === 0 && !gameOver && !spectating) send({ t: 'save', mode: 'auto' });
    if (m.hash) lastHash = m.hash;
    me = m.players[LOCAL];
    scene.entities.playerAges = m.players.map((p) => p.age);
    hud.playerAges = scene.entities.playerAges;
    for (let i = 0; i < m.players.length; i++) {
      const p = m.players[i], prev = lastPlayers[i];
      if (prev && ((p.offers & ~prev.offers) & (1 << LOCAL))) {
        hud.feed(`${nationOf(setup.players[i].nation).name} ${me.offers & (1 << i) ? 'accepted your trade pact' : 'offers a trade pact'}`, 'info', () => teamsPanel?.show());
      }
      if (p.held && !prev?.held && setup.players.findIndex(x => x.team === setup.players[i].team) === i) {
        hud.feed(`Team ${setup.players[i].team} holds the objective. Two minutes to victory.`, 'warn', () => teamsPanel?.show());
      }
    }
    lastPlayers = m.players;
    report.sample(m.tick / TICK_HZ, m.players);
    guide?.update(me, LOCAL, scene.entities.ents, scene.entities.selected);
    queues = m.queues;
    for (const q of queues) {
      const factory = scene.entities.ents.get(q.building);
      if (q.kinds.length && factory?.kind === EntityKind.Factory) factory.production = q.progress;
    }
    const visible: ResourceId[] = ['food', 'timber', 'metal', 'wealth', 'knowledge'];
    if (me.age >= 5) visible.push('oil');
    hud.setEconomy(me, visible);
    hud.setAge(me.age);
    hud.setPopulation(me.pop, me.popCap);
    hud.setIdle(scene.entities.idleCitizens.length);
    scene.setOilVisible(me.age >= 5);
    scene.setRuinsTaken(m.ruins);
    prices = m.prices;
    ruinsTaken = new Set(m.ruins);
    minimap!.setOilVisible(me.age >= 5);
    if (m.territory) {
      territory = m.territory;
      scene.borders.set(m.territory);
      minimap!.setTerritory(m.territory);
    }
    for (const ev of m.events) {
      // One final report and sound when elimination and victory arrive together.
      if (ev.t === 'defeat' && ev.owner === LOCAL && m.events.some(e => e.t === 'victory')) continue;
      handleEvent(ev);
    }
    // After the events, so a razed city's name is still there for its alert.
    cityNames.clear();
    scene.entities.capitals.clear();
    for (const [id, name] of m.cities) {
      cityNames.set(id, name);
      if (CAPITALS.has(name)) scene.entities.capitals.add(id);
    }
    // Completion notices for your own buildings.
    for (const e of scene.entities.ents.values()) {
      if (e.owner !== LOCAL || !ENTITY_DEFS[e.kind].building) continue;
      const prev = lastBuild.get(e.id);
      if (prev !== undefined && prev < 1000 && e.build >= 1000) {
        hud.feed(`${ENTITY_DEFS[e.kind].name} completed`, 'info', () => scene!.camera.lookAt(e.rx, e.rz + 4));
        sound.play('complete');
      }
      lastBuild.set(e.id, e.build);
    }
    refreshCommands();
    hud.setClock(m.tick / TICK_HZ, setup.timeLimit ?? 0);
    const peaceLeft = peaceSecondsLeft(m.tick);
    hud.setPeace(peaceLeft);
    hud.setCapitalLost(me.capitalLost);
    if (peaceWas && peaceLeft <= 0) { hud.feed('The peace is over: attacks are allowed now', 'warn'); sound.play('alert'); }
    peaceWas = peaceLeft > 0;
    teamsPanel?.update(m.players);
    hud.setScore(me.score);
    doomsday = m.doomsday;
    doomsdayLimit = m.doomsdayLimit;
    // As in RoN, the Armageddon clock shows once the first nuke has flown.
    hud.setDoomsday(m.doomsday, m.doomsdayLimit, m.doomsday > 0);
    if (me.embargo > 0 && lastEmbargo === 0) hud.feed(`Nuclear embargo: no nation trades with you; your markets earn nothing for ${Math.ceil(me.embargo / 60)} min`, 'danger');
    else if (me.embargo === 0 && lastEmbargo > 0) hud.feed('The nuclear embargo is lifted: your markets trade again', 'info');
    lastEmbargo = me.embargo;
  }
}

const lastAlert = new Map<string, number>();
/** Show a feed item at most once per `everyMs` for the given key. */
function alertOnce(key: string, everyMs: number, text: string, level: 'info' | 'warn' | 'danger', x?: number, z?: number): boolean {
  const now = performance.now();
  if (now - (lastAlert.get(key) ?? -1e9) < everyMs) return false;
  lastAlert.set(key, now);
  hud!.feed(text, level, x !== undefined ? () => scene!.camera.lookAt(x, z! + 4) : undefined);
  return true;
}

function handleEvent(ev: SimEvent) {
  const s = scene!;
  switch (ev.t) {
    case 'shot': {
      const x = ev.x / FP, z = ev.y / FP;
      const t = s.entities.ents.get(ev.target);
      // Enemy aircraft on our units: say what can answer them (most ground units cannot).
      if (t && t.owner === LOCAL && ev.owner !== LOCAL && ENTITY_DEFS[ev.kind]?.air) {
        const heli = !!ENTITY_DEFS[ev.kind].heli;
        alertOnce(heli ? 'air-heli' : 'air-plane', 90000, heli
          ? 'Enemy helicopters: ranged units, anti-air and fighters can shoot them down'
          : 'Enemy aircraft: only anti-air (flak, mobile SAMs, air defence) and fighters can shoot them down', 'warn', x, z);
      }
      if (s.fog.visibleAt(x, z) || (t && t.seen)) {
        const weapon = weaponOf(ev.kind, ev.missile);
        s.effects.shot(ev.missile, weapon, ev.src, x, z, ev.target, ev.ticks, 1000 / TICK_HZ);
        sound.play(weapon, { x, z });
      }
      break;
    }
    case 'death': {
      const x = ev.x / FP, z = ev.y / FP;
      if (ev.owner === LOCAL || s.fog.visibleAt(x, z)) {
        s.effects.death(ev.kind, x, z, ev.id);
        sound.play(ENTITY_DEFS[ev.kind].building ? 'explosion' : 'death', { x, z });
      }
      const def = ENTITY_DEFS[ev.kind];
      const city = ev.kind === EntityKind.City ? cityNames.get(ev.id) : undefined;
      if (ev.owner === LOCAL && def.building) hud!.feed(`${city ?? def.name} destroyed`, 'danger', () => s.camera.lookAt(x, z + 4));
      else if (city && s.fog.visibleAt(x, z)) hud!.feed(`${city} razed`, 'info', () => s.camera.lookAt(x, z + 4));
      break;
    }
    case 'ruin': {
      const x = ev.x / FP, z = ev.y / FP;
      if (ev.owner === LOCAL) {
        hud!.feed(`Ruins explored: +${ev.amount} ${RESOURCE_LABEL[ev.res as ResourceId].toLowerCase()}`, 'info', () => s.camera.lookAt(x, z + 4));
        sound.play('research');
      }
      if (s.fog.visibleAt(x, z)) s.effects.capture(x, z, '#e4d3b2');
      break;
    }
    case 'capture': {
      const x = ev.x / FP, z = ev.y / FP;
      s.effects.capture(x, z, colorOf(ev.to).tint);
      const city = cityNames.get(ev.id);
      if (ev.to === LOCAL) hud!.feed(`${city ?? 'City'} captured: it joins your nation in 2:13. Until then it has no borders or guns, but cannot be retaken`, 'info', () => s.camera.lookAt(x, z + 4));
      else if (ev.from === LOCAL) hud!.feed(city ? `${city} has fallen` : 'Your city has fallen', 'danger', () => s.camera.lookAt(x, z + 4));
      break;
    }
    case 'trade': {
      if (ev.owner !== LOCAL) break;
      const what = `${ev.lots * TRADE_LOT} ${RESOURCE_LABEL[ev.resource].toLowerCase()}`;
      hud!.feed(ev.buy ? `Bought ${what} for ${ev.wealth} wealth` : `Sold ${what} for ${ev.wealth} wealth`, 'info');
      break;
    }
    case 'capitalLost': {
      const x = ev.x / FP, z = ev.y / FP;
      const who = (p: number) => (p === LOCAL ? 'you' : setup.players[p]?.name ?? nationOf(setup.players[p]?.nation ?? 'tauria').name);
      if (ev.owner === LOCAL) { hud!.feed('Your capital has fallen. Retake it within 3:00 or your nation falls', 'danger', () => s.camera.lookAt(x, z + 4)); sound.play('alert'); }
      else if (ev.by === LOCAL) hud!.feed(`Capital captured. Hold it for 3:00 and ${who(ev.owner)} falls`, 'info', () => s.camera.lookAt(x, z + 4));
      else hud!.feed(`${who(ev.owner)} has lost its capital`, 'info', () => s.camera.lookAt(x, z + 4));
      break;
    }
    case 'capitalRetaken': {
      const x = ev.x / FP, z = ev.y / FP;
      hud!.feed(ev.owner === LOCAL ? 'You have retaken your capital' : 'An enemy has retaken its capital', ev.owner === LOCAL ? 'info' : 'warn', () => s.camera.lookAt(x, z + 4));
      break;
    }
    case 'assimilated': {
      if (ev.owner !== LOCAL) break;
      const x = ev.x / FP, z = ev.y / FP;
      hud!.feed(`${cityNames.get(ev.id) ?? 'A captured city'} has joined your nation`, 'info', () => s.camera.lookAt(x, z + 4));
      break;
    }
    case 'hit': {
      if (ev.melee && s.fog.visibleAt(ev.x / FP, ev.y / FP)) sound.play('sword', { x: ev.x / FP, z: ev.y / FP });
      if (ev.owner !== LOCAL || ev.attackerOwner === LOCAL) break;
      const x = ev.x / FP, z = ev.y / FP;
      const t = s.entities.ents.get(ev.target);
      const building = t && ENTITY_DEFS[t.kind].building;
      // One alert per ~12 tiles area every 15 s.
      const key = `hit:${Math.floor(x / 12)}:${Math.floor(z / 12)}`;
      const subject = building ? ENTITY_DEFS[t!.kind].name : 'Units';
      if (alertOnce(key, 15000, `${subject} under attack · J to jump`, 'danger', x, z)) {
        lastAttack = { x, z };
        minimap!.markAttack(x, z);
        sound.play('alert');
      }
      break;
    }
    case 'tech': {
      if (ev.owner !== LOCAL) break;
      const t = TECHS[ev.tech];
      if (t.type === 'age') { hud!.feed(`Welcome to the ${AGES[t.age + 1].name}`, 'info'); sound.play('age'); }
      else { hud!.feed(`Research complete: ${t.name}`, 'info'); sound.play('research'); }
      break;
    }
    case 'defeat': {
      if (ev.owner === LOCAL && !gameOver && !observing) {
        sound.play('defeat');
        if (!online) void markGameEnded();
        // Out of the game: the whole map opens up so you can watch the rest.
        spectate();
        showEndScreen(uiRoot, 'loss', setup, lastPlayers, lastTick / TICK_HZ, quitToMenu, () => {}, undefined, LOCAL, undefined, report);
      } else if (ev.owner !== LOCAL) {
        hud!.feed(`${setup.players[ev.owner]?.name ?? `Computer ${ev.owner}`} has been defeated`, 'info');
      }
      break;
    }
    case 'victory': {
      if (gameOver) break;
      gameOver = true;
      const won = ev.team === setup.players[LOCAL].team;
      const result = won ? (ev.reason === 'score' ? 'score-win' : 'win') : (ev.reason === 'score' ? 'score-loss' : 'loss');
      // Final summary for everyone, even a player knocked out earlier.
      const winners = setup.players.map((p, i) => ({ p, i })).filter(({ p }) => p.team === ev.team).map(({ i }) => (i === LOCAL && !observing ? 'You' : setup.players[i].name ?? (setup.players[i].ai ? `Computer ${i}` : `Player ${i + 1}`)));
      sound.play(observing || won ? 'victory' : 'defeat');
      finishMatch(won ? 'Win' : 'Loss');
      spectate();
      showEndScreen(uiRoot, result, setup, lastPlayers, lastTick / TICK_HZ, quitToMenu, null, winners.join(' and '), observing ? -1 : LOCAL, ev.reason, report);
      break;
    }
    case 'launch': {
      const nuclear = ev.missile === 'nuke';
      s.effects.launch(ev.x / FP, ev.y / FP, ev.tx / FP, ev.ty / FP, ev.ticks, 1000 / TICK_HZ, nuclear ? 1 : 0.45, ev.missile === 'cruise');
      sound.play('launch');
      // Everyone hears a nuclear launch; conventional missiles only matter to those involved.
      if (nuclear) hud!.feed(ev.owner === LOCAL ? 'Nuclear missile away' : 'Nuclear launch detected', 'danger', () => s.camera.lookAt(ev.tx / FP, ev.ty / FP + 4));
      else if (ev.owner === LOCAL) hud!.feed('Missile away', 'info', () => s.camera.lookAt(ev.tx / FP, ev.ty / FP + 4));
      break;
    }
    case 'nuke':
      s.effects.nuke(ev.x / FP, ev.y / FP, ev.radius);
      sound.play('nuke');
      break;
    case 'blast':
      s.effects.explosion(ev.x / FP, ev.y / FP, 2.2);
      sound.play('explosion');
      break;
    case 'intercept':
      s.effects.intercept(ev.x / FP, ev.y / FP);
      if (ev.shield === LOCAL) hud!.feed('Missile Shield: an enemy missile fell harmlessly', 'info', () => s.camera.lookAt(ev.x / FP, ev.y / FP + 4));
      else if (ev.owner === LOCAL) hud!.feed('Our missile was stopped by a Missile Shield', 'warn');
      break;
    case 'wonder': {
      const d = ENTITY_DEFS[ev.kind];
      hud!.feed(ev.owner === LOCAL ? `${d.name} completed` : `A rival has completed the ${d.name}`, ev.owner === LOCAL ? 'info' : 'warn', () => s.camera.lookAt(ev.x / FP, ev.y / FP + 4));
      break;
    }
    case 'hunted':
      if (ev.owner === LOCAL) hud!.feed(`${ANIMALS[ev.kind as AnimalKind].name}: +${ev.food} food`, 'info', () => s.camera.lookAt(ev.x / FP, ev.y / FP + 4));
      break;
    case 'armageddon':
      if (!gameOver) {
        gameOver = true;
        finishMatch('Draw');
        showEndScreen(uiRoot, 'armageddon', setup, lastPlayers, lastTick / TICK_HZ, quitToMenu, null, undefined, observing ? -1 : LOCAL, undefined, report);
      }
      break;
    case 'attrition':
      if (ev.owner === LOCAL) alertOnce('attrition', 30000, 'Attrition: units moving or fighting in enemy land lose health. A supply wagon nearby stops it', 'warn', ev.x / FP, ev.y / FP);
      break;
  }
}

function start(m: Extract<FromWorker, { t: 'ready' }>) {
  setOwnerColors(setup.players.map((p) => p.color));
  scene = new GameScene(canvas, m.map);
  scene.entities.playerRegions = setup.players.map(p => NATIONS.indexOf(nationOf(p.nation)) + 1);
  // An id reused for another entity leaves every control group.
  scene.entities.onReplaced = (id) => { for (const [n, ids] of groups) groups.set(n, ids.filter((x) => x !== id)); };
  mapData = m.map;
  depositAt = new Map(m.map.deposits.map((d, i) => [d.y * m.map.size + d.x, i]));
  scene.effects.onImpact = (w, x, z) => sound.play(w === 'bomb' || w === 'artillery' ? 'blastBig' : 'blast', { x, z });
  hud = new Hud(uiRoot);
  hud.cityInfo = cityInfo;
  cityLabels = new CityLabels(uiRoot);
  const home = m.map.starts[LOCAL];
  scene.camera.lookAt(home.x + 0.5, home.y + 6);
  minimap = new Minimap(hud.minimapHost, m.map, {
    jump: (x, z) => scene!.camera.lookAt(x, z),
    order: orderMove,
  });
  if (reveal) { scene.fog.enabled = false; minimap.setFog(null); }
  scene.entities.localPlayer = LOCAL;
  hud.onCommand = (id) => runCommand(id, shiftDown);
  hud.onIdle = () => selectNextIdle();
  hud.onGroup = (n) => handleGroupKey(n, false, false);
  hud.onDisarm = disarm;
  hud.onSelectKind = (kind) => {
    menu = 'root';
    const { selected, ents } = scene!.entities;
    for (const id of selected) if (ents.get(id)?.kind !== kind) selected.delete(id);
    disarm();
  };
  hud.onCancelTrain = (building, index) => send({ t: 'cmd', cmd: { type: 'cancelTrain', building, index } });
  pauseMenu = new PauseMenu(uiRoot, !!online, {
    resume: () => {},
    speed: (mult) => { if (online) return; send({ t: 'speed', mult }); if (scene) scene.camera.paused = mult === 0; },
    surrender: () => send({ t: 'cmd', cmd: { type: 'surrender' } }),
    quit: () => quitToMenu(),
    settings: () => openSettings(uiRoot),
    watching: () => spectating,
    save: () => send({ t: 'save' }),
  });
  if (observing) {
    spectate();
    const cycle = document.createElement('button');
    cycle.className = 'btn small observer';
    cycle.title = 'Jump to the next starting city';
    let focus = LOCAL;
    const label = () => {
      const p = setup.players[focus];
      cycle.textContent = `${replaying ? 'Replay' : 'Spectating'} · ${p.name ?? 'Player ' + (focus + 1)} · ${nationOf(p.nation).name} ›`;
    };
    cycle.onclick = () => {
      focus = (focus + 1) % setup.players.length;
      LOCAL = focus;
      scene!.entities.localPlayer = focus;
      const site = m.map.starts[focus];
      scene!.camera.lookAt(site.x + 0.5, site.y + 6);
      label();
    };
    label();
    uiRoot.append(cycle);
    if (replaying) send({ t: 'pause', paused: false });
  }
  if (online && !observing) {
    matchChat = new Chat(text => { if (!spectating) online?.send({ t: 'chat', text }); });
    matchChat.mount(uiRoot);
  }
  if (setup.guided && !observing) guide = new Guide(uiRoot, e => {
    scene!.entities.selected.clear();
    scene!.entities.selected.add(e.id);
    scene!.camera.lookAt(e.rx, e.rz + 4);
    menu = 'root';
    disarm();
  });
  hud.onMenu = () => pauseMenu!.toggle();
  // Who is with whom: opened by clicking the score in the top bar.
  teamsPanel = new TeamsPanel(uiRoot, setup, observing ? -1 : LOCAL, cmd => send({ t: 'cmd', cmd }));
  hud.onTeams = () => teamsPanel!.toggle();
  setupInput();
  refreshCommands();
  hud.feed(`${mapStyle(m.map.type).name} · ${m.map.climate} · seed ${m.map.seed}`);
  if (!observing) hud.feed('Race through the ages and defeat every rival nation.', 'warn');
  const rule = setup.elimination ?? 'cities';
  hud.feed(rule === 'standard' ? 'Capital rule: a nation whose capital is captured has 3:00 to retake it, or it falls'
    : rule === 'sudden' ? 'Sudden death: a nation falls the moment its capital is captured'
    : 'All cities: a nation falls when it has no city left', 'info');
  if (setup.objective && setup.objective !== 'off') {
    const goal = setup.objective === 'wonders' ? 'two wonders' : 'a majority of rare sites';
    hud.feed(`Hold ${goal} for two minutes to win. Click the score for progress.`, 'info', () => teamsPanel?.show());
  }
  if (setup.peaceMinutes) hud.feed(`No attacks for the first ${setup.peaceMinutes} minute${setup.peaceMinutes === 1 ? '' : 's'}.`, 'info');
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
  const single = sel.length === 1 ? sel[0] : undefined;
  const q = single ? queues.find((x) => x.building === single.id) ?? null : null;
  const units = sel.filter((e) => e.owner === LOCAL && !ENTITY_DEFS[e.kind].building);
  const buttons: CommandButton[] = [];
  const hasCitizen = units.some((u) => u.kind === EntityKind.Citizen);
  if (!hasCitizen) menu = 'root';
  if (units.length && menu === 'wonders') {
    const keys = ['Q', 'W', 'E', 'R', 'A', 'S', 'D', 'F'];
    WONDERS.forEach((k, i) => {
      const d = ENTITY_DEFS[k];
      const locked = (d.minAge ?? 0) > (me?.age ?? 0);
      const taken = [...scene!.entities.ents.values()].some((e) => e.kind === k);
      buttons.push({
        id: `place:${k}`, key: keys[i], icon: iconFor(k), title: d.name,
        desc: taken ? `Already standing somewhere in the world. ${d.desc}` : locked ? `Requires the ${AGES[d.minAge!].name}. Wonder: ${d.desc}` : `Wonder: ${d.desc} One per world; worth 500 score.`,
        enabled: !locked && !taken, cost: d.cost, time: d.time,
      });
    });
    buttons.push({ id: 'back', key: 'B', icon: 'back', title: 'Back', desc: 'Return to the build menu.', enabled: true });
  } else if (units.length && (menu === 'build' || units.every((u) => u.kind === EntityKind.Citizen))) {
    // Citizens show what they can build straight away (move with right-click).
    const onlyCitizens = units.every((u) => u.kind === EntityKind.Citizen);
    CITIZEN_BUILDS.forEach(([key, k]) => {
      const d = ENTITY_DEFS[k];
      const locked = (d.minAge ?? 0) > (me?.age ?? 0);
      buttons.push({
        id: `place:${k}`, key, icon: iconFor(k), title: d.name,
        desc: locked ? `Requires the ${AGES[d.minAge!].name}. ${d.desc}` : d.desc,
        enabled: !locked, cost: d.cost, time: d.time,
      });
    });
    // Fixed air defence: the age's own emplacement (flak gun, then radar, then SAM).
    const adKind = airDefenseFor(me?.age ?? 0) ?? EntityKind.AirDefenseGun;
    const ad = ENTITY_DEFS[adKind];
    const adLocked = airDefenseFor(me?.age ?? 0) === null;
    const owned = [...scene!.entities.ents.values()].filter((e) => e.owner === LOCAL && AIR_DEFENSES.includes(e.kind)).length;
    buttons.push({
      id: `place:${adKind}`, key: 'C', icon: iconFor(adKind), title: ad.name,
      desc: adLocked ? `Requires the ${AGES[ad.minAge!].name}. ${ad.desc}` : `${ad.desc} Range ${ad.attack!.range} tiles. Each one you own makes the next dearer.`,
      enabled: !adLocked, cost: { timber: 120 + 25 * owned, metal: 120 + 25 * owned }, time: ad.time,
    });
    buttons.push({ id: 'wonders-menu', key: 'X', icon: 'wonder', title: 'Wonders', desc: 'View the eight wonders in age order. Each can be built once per world.', enabled: true });
    if (onlyCitizens) buttons.push({ id: 'stop', key: 'B', icon: 'stop', title: 'Stop', desc: 'Halt all current orders. Right-click the ground to move, a building to build or work there.', enabled: true });
    else buttons.push({ id: 'back', key: 'B', icon: 'back', title: 'Back', desc: 'Return to unit commands.', enabled: true });
  } else if (units.length) {
    buttons.push(
      { id: 'move', key: 'Q', icon: 'move', title: 'Move', desc: 'Move to a location. Right-click does the same; Shift queues waypoints.', enabled: true },
      { id: 'attack', key: 'W', icon: 'attack', title: 'Attack move', desc: 'Move and fight every enemy met on the way. Right-click an enemy to attack it.', enabled: units.some((u) => !!ENTITY_DEFS[u.kind].attack) },
      { id: 'stop', key: 'S', icon: 'stop', title: 'Stop', desc: 'Halt all current orders.', enabled: true },
    );
    // Formations for a land army.
    if (units.filter((u) => { const d = ENTITY_DEFS[u.kind]; return d.attack && !d.air && !d.naval; }).length >= 2) {
      const forms: [Formation | null, string, IconName, string, string][] = [
        ['line', 'Z', 'formLine', 'Line formation', 'Melee in front, ranged behind, siege at the back, cavalry on the wings. The army marches at the pace of its slowest unit.'],
        ['box', 'X', 'formBox', 'Box formation', 'Melee and cavalry on the outside guard ranged units and siege inside. Marches together.'],
        ['column', 'C', 'formColumn', 'Column formation', 'A narrow column for passes, fords and roads. Marches together.'],
        ['wedge', 'B', 'formWedge', 'Wedge formation', 'Advance with a pointed front. Infantry leads, with ranged units and siege behind.'],
        [null, 'V', 'formLoose', 'Loose', 'No formation: every unit moves at its own speed.'],
      ];
      for (const [f, key, icon, title, desc] of forms) buttons.push({ id: `form:${f ?? 'loose'}`, key, icon, title, desc, enabled: true, on: formation === f });
    }
    if (units.some((u) => ENTITY_DEFS[u.kind].capacity)) {
      buttons.push({ id: 'unload', key: 'E', icon: 'unload', title: 'Unload', desc: 'Sail to the shore you click and land everyone aboard. Right-clicking land with a transport does the same.', enabled: true });
    }
    if (hasCitizen) {
      buttons.push({ id: 'build-menu', key: 'B', icon: 'build', title: 'Build', desc: 'Farms, woodcutter\'s camps, mines and cities. Right-click one of your buildings to work there.', enabled: true });
    }
  } else if (sel.length === 1 && sel[0].owner === LOCAL && ENTITY_DEFS[sel[0].kind].building) {
    const b = sel[0];
    const def = ENTITY_DEFS[b.kind];
    // Market: buy (top row) and sell (second row) 100 at a time for wealth, at shared prices.
    if (b.kind === EntityKind.Market && b.build >= 1000 && me) {
      const embargo = me.embargo > 0;
      TRADE_RESOURCES.forEach((r, i) => {
        if (r === 'oil' && me!.age < 5) return;
        const label = RESOURCE_LABEL[r].toLowerCase();
        const price = prices[i], pay = sellPrice(price);
        const note = embargo ? 'No trading while under a nuclear embargo. ' : '';
        buttons.push({
          id: `buy:${r}`, key: ['Q', 'W', 'E', 'R'][i], icon: r, title: `Buy ${TRADE_LOT} ${label}`,
          desc: `${note}Costs ${price} wealth. Every purchase raises the price for everyone; prices drift back to ${BASE_PRICE}. Shift+click buys 500.`,
          enabled: !embargo && me!.res.wealth >= price, cost: { wealth: price },
        });
        buttons.push({
          id: `sell:${r}`, key: ['A', 'S', 'D', 'F'][i], icon: r, title: `Sell ${TRADE_LOT} ${label}`,
          desc: `${note}Pays ${pay} wealth. Every sale lowers the price for everyone. Shift+click sells 500.`,
          enabled: !embargo && (me!.res as unknown as Record<string, number>)[r] >= TRADE_LOT, cost: { [r]: TRADE_LOT },
        });
      });
    }
    if (b.build >= 1000 && def.trains && me) {
      const keys = ['Q', 'W', 'E', 'R'];
      const upKeys = ['A', 'S', 'D', 'F'];
      def.trains.forEach((base, i) => {
        // Train the line's current tier; offer the next upgrade beside it.
        const line = lineAt(base, me!.age);
        const k = line ? me!.tiers[line] : base;
        const d = ENTITY_DEFS[k];
        const n = q ? q.kinds.filter((x) => x === k).length : 0;
        const locked = (d.minAge ?? 0) > me!.age;
        if (isMissile(k)) {
          const spec = missileSpec(k, me!.age, me!.levels.military);
          const block = missileBlock(k, me!.levels.military, lastTick, setup.nukesAfter);
          const what = spec.nuclear
            ? `Reaches anywhere on the map; units in a ${spec.radius}-tile blast die and buildings lose ${spec.buildingPct}% of their structure. Each launch moves the Armageddon clock (${doomsday} of ${doomsdayLimit}) and puts your team under a two-minute trade embargo.`
            : `Hits one spot up to ${spec.range} tiles from the silo for ${spec.damage} damage. Does not move the Armageddon clock.`;
          buttons.push({
            id: `train:${base}`, key: keys[i], icon: k === EntityKind.Nuke ? 'nuke' : 'rocket', title: `Build ${spec.name === 'ICBM' ? spec.name : spec.name.toLowerCase()}`,
            desc: `${block ? `${block} ` : ''}${what} Every one you hold${spec.nuclear ? ' or have fired' : ''} makes the next dearer.`,
            enabled: !locked && !block, cost: k === EntityKind.Nuke ? me!.missileCost.nuke : me!.missileCost.rocket, time: d.time, badge: n || undefined,
          });
          return;
        }
        buttons.push({
          id: `train:${base}`, key: keys[i], icon: iconFor(k), title: `Train ${d.name.toLowerCase()}`,
          desc: locked ? `Requires the ${AGES[d.minAge!].name}. ${d.desc}` : `${d.desc}${counterTip(d)} Shift+click queues 5.`,
          enabled: !locked, cost: d.cost, time: d.time, badge: n || undefined,
        });
        if (line) {
          const next = Object.values(ENTITY_DEFS).find((x) => x.line === line && x.tier === (d.tier ?? 0) + 1);
          // Upgrades are researched where the line's first unit is trained (armor at the factory).
          if (next && TECHS[3000 + next.kind]?.at === b.kind) buttons.push(techButton(3000 + next.kind, upKeys[i]));
        }
      });
      if (b.kind !== EntityKind.MissileSilo) buttons.push({ id: 'rally', key: 'T', icon: 'rally', title: 'Set rally point', desc: 'New units walk here. Rally onto a farm, camp or mine to put new citizens to work. Right-click also sets it.', enabled: true });
    }
    if (b.build >= 1000 && b.kind === EntityKind.Dock && b.owner === LOCAL && me) {
      const pf = ENTITY_DEFS[EntityKind.OilPlatform];
      const locked = (pf.minAge ?? 0) > me.age;
      buttons.push({
        id: `place:${EntityKind.OilPlatform}`, key: 'G', icon: 'platform', title: 'Raise oil platform',
        desc: locked ? `Requires the ${AGES[pf.minAge!].name}. ${pf.desc}` : pf.desc, enabled: !locked, cost: pf.cost, time: pf.time,
      });
    }
    if (b.build >= 1000 && b.kind === EntityKind.MissileSilo) {
      const nukes = b.aux & 0xff, rockets = b.aux >> 8;
      const age = me?.age ?? 6;
      const mil = me?.levels.military ?? 7;
      const rs = missileSpec(EntityKind.Rocket, age, mil), ns = missileSpec(EntityKind.Nuke, age, mil);
      buttons.push({ id: 'launch-rocket', key: 'A', icon: 'rocket', title: `Fire ${rs.name.toLowerCase()}`, desc: `Click a point up to ${rs.range} tiles from this silo. A Missile Shield stops it over the enemy's land.`, enabled: rockets > 0, badge: rockets || undefined });
      buttons.push({ id: 'launch-nuke', key: 'S', icon: 'nuke', title: `Launch ${ns.name === 'ICBM' ? ns.name : ns.name.toLowerCase()}`, desc: `Click anywhere on the map. Moves the Armageddon clock to ${doomsday + 1} of ${doomsdayLimit}: at ${doomsdayLimit} the world ends and everyone loses. A Missile Shield stops it over the enemy's land.`, enabled: nukes > 0, badge: nukes || undefined });
    }
    if (b.build >= 1000 && b.kind === EntityKind.Library && me) {
      if (me.age < AGES.length - 1) buttons.push(techButton(TECH_BASE + me.age + 1, 'Q'));
      LIBRARY_LINES.forEach((line, i) => {
        const lvl = me!.levels[line];
        if (lvl < MAX_LINE_LEVEL) buttons.push(techButton(lineTechId(line, lvl + 1), ['A', 'S', 'D', 'F'][i]));
      });
      if (me.age >= 6 && !me.techs.includes(MISSILE_SHIELD)) buttons.push(techButton(MISSILE_SHIELD, 'G'));
    }
  }
  // Selection and queue details change on snapshots and input, never on interpolated frames.
  const library = single?.kind === EntityKind.Library && single.owner === LOCAL && single.build >= 1000;
  hud!.setSelection(sel, q, library && me ? me : undefined);
  scene!.camera.viewBottom = sel.length ? hud!.panelHeight : 0;
  if (q?.rally && single?.owner === LOCAL) scene!.showRally(q.rally[0] / FP, q.rally[1] / FP, colorOf(LOCAL).tint);
  else scene!.showRally(null);
  let pending = armed ?? (placing !== null ? `place:${placing}` : undefined);
  // A casualty or a menu change can remove the command while we're targeting.
  if (pending && !buttons.some(b => b.id === pending && b.enabled)) {
    clearTargeting();
    pending = undefined;
  }
  hud!.setCommands(spectating ? [] : buttons, pending);
  refreshGroups();
}

function refreshGroups() {
  const { selected, ents } = scene!.entities;
  for (const [n, ids] of groups) {
    // Remove casualties before their ids can be reused in a later snapshot.
    let count = 0;
    let allSelected = true;
    for (const id of ids) {
      if (ents.get(id)?.owner !== LOCAL) continue;
      ids[count++] = id;
      if (!selected.has(id)) allSelected = false;
    }
    ids.length = count;
    hud!.setGroup(n, count, allSelected && selected.size === count);
    if (!count) groups.delete(n);
  }
}

function runCommand(id: string, shift = false) {
  const ids = selectedUnits().map((e) => e.id);
  if (id === 'stop') {
    if (armed || placing !== null) disarm();
    send({ t: 'cmd', cmd: { type: 'stop', ids } });
  } else if (id === 'move' || id === 'rally' || id === 'attack' || id === 'unload' || id === 'launch-rocket' || id === 'launch-nuke') {
    armed = id;
    placing = null;
    s_hideGhost();
    setCursor('target');
    refreshCommands();
  } else if (id === 'build-menu') {
    menu = 'build';
    refreshCommands();
  } else if (id === 'wonders-menu') {
    menu = 'wonders';
    refreshCommands();
  } else if (id === 'back') {
    menu = menu === 'wonders' ? 'build' : 'root';
    cancelPlacing();
  } else if (id.startsWith('form:')) {
    const f = id.slice(5);
    formation = f === 'loose' ? null : (f as Formation);
    refreshCommands();
  } else if (id.startsWith('place:')) {
    const kind = Number(id.slice(6)) as EntityKind;
    if (me && !canAfford(me.res, ENTITY_DEFS[kind].cost)) {
      hud!.feed(`Still needed for ${ENTITY_DEFS[kind].name} · ${missing(ENTITY_DEFS[kind].cost)}`, 'warn');
      return;
    }
    placing = kind;
    armed = null;
    setCursor('none');
    refreshCommands();
    updateGhost();
  } else if (id.startsWith('tech:')) {
    const tech = Number(id.slice(5));
    const b = selectedEnts()[0];
    if (!b || !me) return;
    const cost = techCost(TECHS[tech], me.levels.science);
    if (!canAfford(me.res, cost)) { hud!.feed(`Still needed · ${missing(cost)}`, 'warn'); return; }
    send({ t: 'cmd', cmd: { type: 'train', building: b.id, kind: tech, count: 1 } });
  } else if (id.startsWith('buy:') || id.startsWith('sell:')) {
    const [kind, resource] = id.split(':');
    send({ t: 'cmd', cmd: { type: 'trade', resource: resource as TradeResource, buy: kind === 'buy', lots: shift ? 5 : 1 } });
    sound.acknowledge(selectedUnits()[0]?.kind, true);
  } else if (id.startsWith('train:')) {
    const base = Number(id.slice(6));
    const b = selectedEnts()[0];
    if (!b) return;
    const line = me ? lineAt(base, me.age) : ENTITY_DEFS[base].line;
    const kind = line && me ? me.tiers[line] : base;
    if (me && !canAfford(me.res, ENTITY_DEFS[kind].cost)) {
      hud!.feed(`Still needed · ${missing(ENTITY_DEFS[kind].cost)}`, 'warn');
      return;
    }
    send({ t: 'cmd', cmd: { type: 'train', building: b.id, kind: base, count: shift ? 5 : 1 } });
  }
}

/** Command button for a research item, with its gate shown in the tooltip. */
function techButton(tech: number, key: string): CommandButton {
  const t = TECHS[tech];
  const p = me!;
  const busy = p.researching.includes(tech);
  const ageLocked = p.age < t.age;
  const prereq = t.type === 'line' ? p.levels[t.line!] === t.level! - 1 : t.type === 'upgrade' ? p.tiers[t.unitLine!] === t.from
    : t.type === 'shield' ? p.levels.military >= MAX_LINE_LEVEL : p.age === t.age;
  let desc = t.desc;
  if (t.type === 'age') {
    const unlocks = Object.values(ENTITY_DEFS).filter(d => d.minAge === t.age + 1 && d.building && !d.wonder);
    if (unlocks.length) desc += ` New buildings include ${unlocks.slice(0, 3).map(d => d.name).join(', ')}.`;
  } else if (t.type === 'upgrade' && t.to !== undefined) desc += counterTip(ENTITY_DEFS[t.to]);
  else if (t.line === 'commerce' && RESOURCES.some(r => p.rawRates[r] > p.rates[r])) desc += ' Your workers are already hitting a gather cap.';
  if (busy) desc = `In progress. ${desc}`;
  else if (ageLocked) desc = `Requires the ${AGES[t.age].name}. ${desc}`;
  else if (!prereq && t.type === 'shield') desc = `Requires Military ${MAX_LINE_LEVEL}. ${desc}`;
  return {
    id: `tech:${tech}`, key, icon: iconFor(tech), title: t.name, desc,
    enabled: !busy && !ageLocked && prereq, cost: techCost(t, p.levels.science), time: t.time,
  };
}

function missing(cost: Partial<Record<ResourceId, number>>): string {
  return missingResources(cost, me!.res);
}

function s_hideGhost() {
  scene!.ghost.hide();
  hud!.placeHint(null);
}

function cancelPlacing() {
  placing = null;
  s_hideGhost();
  refreshCommands();
}

/** Placement rules on the client, built from the latest snapshot. */
function clientPlacement(): PlacementContext {
  const s = scene!;
  const S = s.map.size;
  const occ = new Uint8Array(S * S);
  const blds: { kind: number; owner: number; x: number; y: number }[] = [];
  for (const e of s.entities.ents.values()) {
    if (!ENTITY_DEFS[e.kind].building) continue;
    blds.push({ kind: e.kind, owner: e.owner, x: e.fx / FP, y: e.fy / FP });
    const [x0, y0, x1, y1] = footprintRect(e.kind, e.fx, e.fy);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < S && y < S) occ[y * S + x] = 1;
  }
  return {
    map: s.map,
    occupied: (tx, ty) => tx < 0 || ty < 0 || tx >= S || ty >= S || occ[ty * S + tx] === 1,
    territoryOwner: (tx, ty) => (territory && tx >= 0 && ty >= 0 && tx < S && ty < S ? territory[ty * S + tx] : -1),
    buildings: () => blds,
  };
}

let placementCtx: PlacementContext | null = null;
let placementCtxTick = -1;
function placementAt(): { x: number; y: number; ok: boolean; reason?: string } | null {
  if (placing === null) return null;
  const p = scene!.pickGround(mouse.x, mouse.y);
  if (!p) return null;
  if (!placementCtx || placementCtxTick !== lastTick) { placementCtx = clientPlacement(); placementCtxTick = lastTick; }
  const [x, y] = snapBuilding(placing, Math.round(p.x * FP), Math.round(p.z * FP));
  const res = checkPlacement(placementCtx, LOCAL, placing, x, y);
  let ok = res.ok;
  let reason = res.reason;
  if (ok && me && !canAfford(me.res, ENTITY_DEFS[placing].cost)) { ok = false; reason = `Still needed · ${missing(ENTITY_DEFS[placing].cost)}`; }
  if (ok && placing === EntityKind.City && me) {
    const cities = [...scene!.entities.ents.values()].filter((e) => e.owner === LOCAL && e.kind === EntityKind.City).length;
    if (cities >= me.cityLimit) { ok = false; reason = `City limit reached (${me.cityLimit}). Civic research raises it.`; }
  }
  return { x, y, ok, reason };
}

function updateGhost() {
  const at = placementAt();
  if (!at || placing === null) { s_hideGhost(); return; }
  scene!.ghost.show(placing, at.x / FP, at.y / FP, at.ok);
  hud!.placeHint(at.ok ? ENTITY_DEFS[placing].name : at.reason ?? 'Cannot build here', mouse.x, mouse.y, at.ok);
}

let cursor: CursorKind = 'none';
function setCursor(k: CursorKind) {
  if (k === cursor) return;
  cursor = k;
  canvas.style.cursor = CURSORS[k];
}

/** Pick the cursor for what is under the mouse, given the selection (RoN-style context cursors). */
function updateCursor() {
  if (!scene) return;
  if (armed) { setCursor('target'); return; }
  if (placing !== null) { setCursor('none'); return; }
  if (!scene.entities.selected.size) { setCursor('none'); return; }
  let citizen = false, fighter = false, passenger = false;
  for (const id of scene.entities.selected) {
    const u = scene.entities.ents.get(id);
    if (!u || u.owner !== LOCAL) continue;
    const def = ENTITY_DEFS[u.kind];
    if (def.building) continue;
    if (u.kind === EntityKind.Citizen) citizen = true;
    if (def.attack) fighter = true;
    if (!def.naval && !def.air) passenger = true;
  }
  if (!citizen && !fighter && !passenger) { setCursor('none'); return; }
  const hit = pickEntity(mouse.x, mouse.y);
  if (!hit) {
    const g = citizen ? scene.pickGround(mouse.x, mouse.y) : null;
    setCursor(g && scene.animals.pick(g.x, g.z) >= 0 ? 'work' : 'none');
    return;
  }
  if (isEnemy(hit.owner) && fighter) { setCursor('attack'); return; }
  if (hit.owner === LOCAL) {
    const d = ENTITY_DEFS[hit.kind];
    if (d.capacity && passenger) { setCursor('board'); return; }
    if (d.building && citizen && (hit.build < 1000 || d.gather || hit.hp < hit.maxHp)) { setCursor('work'); return; }
  }
  setCursor('none');
}

function clearTargeting() {
  armed = null;
  placing = null;
  if (scene) s_hideGhost();
  setCursor('none');
}

function disarm() {
  clearTargeting();
  refreshCommands();
}

/** The formation armies take when moved (null: loose, as before). */
let formation: Formation | null = 'line';
/** Formation for an order to these units: only for a land army of two or more soldiers. */
function formationFor(ids: number[]): Formation | undefined {
  if (!formation || !scene) return undefined;
  let soldiers = 0;
  for (const id of ids) {
    const e = scene.entities.ents.get(id);
    const d = e && ENTITY_DEFS[e.kind];
    if (d && d.attack && !d.air && !d.naval) soldiers++;
  }
  return soldiers >= 2 ? formation : undefined;
}

function orderMove(x: number, z: number, queue: boolean) {
  const ids = selectedUnits().map((e) => e.id);
  if (!ids.length) return;
  send({ t: 'cmd', cmd: { type: 'move', ids, x: Math.round(x * FP), y: Math.round(z * FP), queue, formation: formationFor(ids) } });
  sound.acknowledge(selectedUnits()[0]?.kind, true);
  scene!.markers.spawn(x, scene!.groundY(x, z), z, queue ? FX.moveQueued : FX.move);
}

/** Select every unit of the given kind that is on screen (double-click / Ctrl+click). */
function selectSameKindOnScreen(kind: number, owner: number, add: boolean) {
  const s = scene!;
  if (!add) s.entities.selected.clear();
  for (const ent of s.entities.ents.values()) {
    if (ent.kind !== kind || ent.owner !== owner || !ent.seen) continue;
    const p = entityPoint(s, ent);
    if (p.visible && p.x >= 0 && p.x <= window.innerWidth && p.y >= s.camera.viewTop && p.y <= window.innerHeight - s.camera.viewBottom &&
        (p.x >= hud!.panelHeight || p.y <= window.innerHeight - hud!.panelHeight)) s.entities.selected.add(ent.id);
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
  if (ctrl || shift) {
    if (sel.size && !selectedEnts().some(e => e.owner === LOCAL)) {
      hud!.feed('Select your own units or buildings first');
      return;
    }
    const members = new Set(ctrl ? [] : groups.get(n));
    for (const id of sel) if (scene!.entities.ents.get(id)?.owner === LOCAL) members.add(id);
    groups.set(n, [...members]);
    hud!.feed(members.size ? `Group ${n} · ${members.size} assigned` : `Group ${n} cleared`);
    refreshGroups();
    return;
  }
  const ids = groups.get(n);
  if (!ids?.length) { hud!.feed(`Ctrl+${n} assigns this selection`); return; }
  sel.clear();
  ids.forEach((id) => sel.add(id));
  const now = performance.now();
  if (lastGroupKey.n === n && now - lastGroupKey.t < 350) centerOnSelection();
  lastGroupKey = { n, t: now };
  menu = 'root';
  disarm();
}

function selectNextIdle() {
  const s = scene!;
  const idle = s.entities.idleCitizens;
  if (!idle.length) { hud!.feed('No idle citizens'); return; }
  idleCursor = (idleCursor + 1) % idle.length;
  const e = idle[idleCursor];
  s.entities.selected.clear();
  s.entities.selected.add(e.id);
  s.camera.lookAt(e.rx, e.rz + 4);
  menu = 'root';
  disarm();
}
let idleCursor = -1;

function orderUnload(x: number, z: number) {
  for (const t of selectedUnits().filter((u) => ENTITY_DEFS[u.kind].capacity)) {
    send({ t: 'cmd', cmd: { type: 'unload', transport: t.id, x: Math.round(x * FP), y: Math.round(z * FP) } });
  }
  scene!.markers.spawn(x, scene!.groundY(x, z), z, FX.moveQueued);
}

function isEnemy(owner: number): boolean {
  return owner !== LOCAL && setup.players[owner]?.team !== setup.players[LOCAL].team;
}

/** Seconds left of the no-attack period at `tick` (0 or less when it is over). */
function peaceSecondsLeft(tick = lastTick): number {
  return (setup.peaceMinutes ?? 0) * 60 - tick / TICK_HZ;
}

function orderAttack(target: RenderEnt) {
  const s = scene!;
  const peace = peaceSecondsLeft();
  if (peace > 0) {
    // No fighting yet: the order becomes a move, and the player hears why.
    const left = Math.ceil(peace);
    alertOnce('peace', 5000, `No attacks for another ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`, 'warn', target.rx, target.rz);
    send({ t: 'cmd', cmd: { type: 'move', ids: selectedUnits().map((u) => u.id), x: Math.round(target.rx * FP), y: Math.round(target.rz * FP) } });
    sound.acknowledge(selectedUnits()[0]?.kind, true);
    return;
  }
  const sel = selectedUnits();
  const fighters = sel.filter((u) => ENTITY_DEFS[u.kind].attack).map((u) => u.id);
  const others = sel.filter((u) => !ENTITY_DEFS[u.kind].attack).map((u) => u.id);
  if (fighters.length) send({ t: 'cmd', cmd: { type: 'attack', ids: fighters, target: target.id } });
  sound.acknowledge(selectedUnits()[0]?.kind, true);
  if (others.length) send({ t: 'cmd', cmd: { type: 'move', ids: others, x: Math.round(target.rx * FP), y: Math.round(target.rz * FP) } });
  s.markers.spawn(target.rx, s.groundY(target.rx, target.rz), target.rz, FX.attack);
}
let shiftDown = false;

function rightClick(cx: number, cy: number, shift: boolean) {
  const s = scene!;
  const sel = selectedEnts().filter((e) => e.owner === LOCAL);
  const citizens = sel.filter((e) => e.kind === EntityKind.Citizen).map((e) => e.id);
  const hit = pickEntity(cx, cy);
  const target = hit && hit.owner === LOCAL && ENTITY_DEFS[hit.kind].building ? hit : null;
  const p = s.pickGround(cx, cy);
  // Buildings selected: set the rally point.
  if (sel.length && sel.every((e) => ENTITY_DEFS[e.kind].building)) {
    const pt = target ? { x: target.rx, z: target.rz } : p ? { x: p.x, z: p.z } : null;
    if (!pt) return;
    for (const b of sel) if (ENTITY_DEFS[b.kind].trains) send({ t: 'cmd', cmd: { type: 'rally', building: b.id, x: Math.round(pt.x * FP), y: Math.round(pt.z * FP) } });
    s.markers.spawn(pt.x, s.groundY(pt.x, pt.z), pt.z, FX.rally);
    return;
  }
  // Land units onto one of your transports: board it.
  if (hit && hit.owner === LOCAL && ENTITY_DEFS[hit.kind].capacity) {
    const riders = sel.filter((u) => !ENTITY_DEFS[u.kind].building && !ENTITY_DEFS[u.kind].naval).map((u) => u.id);
    if (riders.length) {
      send({ t: 'cmd', cmd: { type: 'board', ids: riders, transport: hit.id } });
      s.markers.spawn(hit.rx, WATER_Y, hit.rz, FX.work);
      return;
    }
  }
  // Transports right-clicked on land: unload there.
  if (p && sel.length && sel.every((u) => ENTITY_DEFS[u.kind].capacity) && p.y > WATER_Y + 0.05) {
    orderUnload(p.x, p.z);
    return;
  }
  // Enemy under the cursor: attack it.
  if (hit && isEnemy(hit.owner) && sel.some((u) => !ENTITY_DEFS[u.kind].building)) {
    orderAttack(hit);
    return;
  }
  // Citizens on a wild animal: hunt it.
  const animal = citizens.length && p ? s.animals.pick(p.x, p.z) : -1;
  if (animal >= 0) {
    send({ t: 'cmd', cmd: { type: 'hunt', ids: citizens, animal } });
    const a = s.animals.info(animal)!;
    s.markers.spawn(a.x, s.groundY(a.x, a.z), a.z, FX.work);
    const rest = sel.filter((e) => e.kind !== EntityKind.Citizen).map((e) => e.id);
    if (rest.length) send({ t: 'cmd', cmd: { type: 'move', ids: rest, x: Math.round(p!.x * FP), y: Math.round(p!.z * FP), queue: shift } });
    return;
  }
  // Citizens on one of your buildings: build it, repair it, or work there.
  if (target && citizens.length && (target.build < 1000 || ENTITY_DEFS[target.kind].gather || target.hp < target.maxHp)) {
    send({ t: 'cmd', cmd: { type: 'work', ids: citizens, target: target.id } });
    s.markers.spawn(target.rx, s.groundY(target.rx, target.rz), target.rz, FX.work);
    const rest = sel.filter((e) => e.kind !== EntityKind.Citizen).map((e) => e.id);
    if (rest.length && p) send({ t: 'cmd', cmd: { type: 'move', ids: rest, x: Math.round(p.x * FP), y: Math.round(p.z * FP), queue: shift } });
    return;
  }
  if (p) orderMove(p.x, p.z, shift);
}

function setupInput() {
  const s = scene!;
  let down: { x: number; y: number } | null = null;
  let lastClick = { id: -1, t: 0 };
  const box = hud!.selbox;

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => { if (e.key === 'Shift') shiftDown = true; });
  window.addEventListener('keyup', (e) => { if (e.key === 'Shift') shiftDown = false; });
  window.addEventListener('blur', () => {
    shiftDown = false;
    down = null;
    box.style.display = 'none';
  });
  canvas.addEventListener('mousemove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    if (placing !== null) updateGhost();
  });
  window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
  canvas.addEventListener('mousedown', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    if (e.button === 0) {
      if (placing !== null) {
        const at = placementAt();
        if (at && at.ok) {
          const ids = selectedUnits().filter((u) => u.kind === EntityKind.Citizen).map((u) => u.id);
          send({ t: 'cmd', cmd: { type: 'build', ids, kind: placing, x: at.x, y: at.y } });
          sound.play('build');
          if (!e.shiftKey) { menu = 'root'; cancelPlacing(); }
        } else if (at) hud!.feed(at.reason ?? 'Cannot build here', 'warn');
        return;
      }
      if (armed === 'rally') {
        const pick = s.pickGround(e.clientX, e.clientY);
        if (pick) {
          disarm();
          rightClick(e.clientX, e.clientY, false);
        }
        return;
      }
      if (armed === 'launch-rocket' || armed === 'launch-nuke') {
        const p = s.pickGround(e.clientX, e.clientY);
        const silo = selectedEnts().find((x) => x.kind === EntityKind.MissileSilo && x.owner === LOCAL);
        const missile = armed === 'launch-rocket' ? 'rocket' : 'nuke';
        const rspec = missileSpec(EntityKind.Rocket, me?.age ?? 6, me?.levels.military ?? 7);
        const range = missile === 'rocket' ? rspec.range : 0;
        if (peaceSecondsLeft() > 0) {
          hud!.feed('No attacks yet: missiles can be launched when the peace is over', 'warn');
        } else if (p && silo && range && Math.hypot(p.x - silo.rx, p.z - silo.rz) > range) {
          hud!.feed(`Out of range: a ${rspec.name.toLowerCase()} reaches ${range} tiles from its silo`, 'warn');
        } else if (p && silo) {
          send({ t: 'cmd', cmd: { type: 'launch', silo: silo.id, x: Math.round(p.x * FP), y: Math.round(p.z * FP), missile } });
          s.markers.spawn(p.x, s.groundY(p.x, p.z), p.z, FX.attack);
        }
        disarm();
        return;
      }
      if (armed === 'unload') {
        const p = s.pickGround(e.clientX, e.clientY);
        if (p) orderUnload(p.x, p.z);
        disarm();
        return;
      }
      if (armed === 'attack') {
        const p = s.pickGround(e.clientX, e.clientY);
        const target = pickEntity(e.clientX, e.clientY);
        if (target && target.owner !== LOCAL && isEnemy(target.owner)) orderAttack(target);
        else if (p) {
          const ids = selectedUnits().map((u) => u.id);
          if (ids.length) send({ t: 'cmd', cmd: { type: 'attackMove', ids, x: Math.round(p.x * FP), y: Math.round(p.z * FP), formation: formationFor(ids) } });
          s.markers.spawn(p.x, s.groundY(p.x, p.z), p.z, FX.attack);
        }
        if (!e.shiftKey) disarm();
        return;
      }
      if (armed === 'move') {
        const p = s.pickGround(e.clientX, e.clientY);
        if (p) orderMove(p.x, p.z, e.shiftKey);
        if (!e.shiftKey) disarm();
        return;
      }
      down = { x: e.clientX, y: e.clientY };
    } else if (e.button === 2) {
      if (placing !== null) { cancelPlacing(); return; }
      if (armed) return disarm();
      rightClick(e.clientX, e.clientY, e.shiftKey);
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
    menu = 'root';
    if (isBox) {
      // Box selects your own units; buildings only if no units are inside.
      const hits: RenderEnt[] = [];
      for (const ent of s.entities.ents.values()) {
        if (ent.owner !== LOCAL) continue;
        if (!ent.seen) continue;
        const p = entityPoint(s, ent);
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
    if (sel.size) sound.acknowledge(selectedEnts()[0]?.kind, false);
    refreshCommands();
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.defaultPrevented || e.altKey) return;
    if (pauseMenu?.open) {
      if (e.key === 'Escape' || e.key === 'F10') { e.preventDefault(); pauseMenu.close(); }
      return;
    }
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input, select, textarea'))) return;
    if (e.key === 'Escape') {
      if (placing !== null || armed) { disarm(); return; }
      if (menu === 'wonders') { runCommand('back'); return; }
      if (menu === 'build') { menu = 'root'; refreshCommands(); return; }
      s.entities.selected.clear();
      refreshCommands();
      return;
    }
    if (/^Digit[1-9]$/.test(e.code)) {
      e.preventDefault();
      handleGroupKey(Number(e.code.slice(5)), e.ctrlKey || e.metaKey, e.shiftKey);
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (e.key.toLowerCase() === 'j') {
      if (lastAttack) s.camera.lookAt(lastAttack.x, lastAttack.z + 4);
      else hud!.feed('No attacks reported');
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
    if (e.key.length === 1 && hud!.handleKey(e.key)) e.preventDefault();
  });
}

// One projection per candidate, shared by click, hover, box and same-type selection.
const screenPoint = { x: 0, y: 0, visible: false };
function entityPoint(s: GameScene, ent: RenderEnt) {
  const def = ENTITY_DEFS[ent.kind];
  if (def.air && ent.airY !== undefined) return s.toScreen(ent.airX!, ent.airY, ent.airZ!, screenPoint);
  const base = def.naval ? WATER_Y : s.groundY(ent.rx, ent.rz);
  return s.toScreen(ent.rx, base + (def.building ? 1 : 0.4), ent.rz, screenPoint);
}

function pickEntity(cx: number, cy: number): RenderEnt | null {
  const s = scene!;
  let best: RenderEnt | null = null;
  let bestD = Infinity;
  for (const ent of s.entities.ents.values()) {
    if (!ent.seen) continue;
    const big = ENTITY_DEFS[ent.kind].building;
    const p = entityPoint(s, ent);
    if (!p.visible) continue;
    const dx = p.x - cx, dy = p.y - cy;
    const d = dx * dx + dy * dy;
    const r = big ? 60 : 24;
    if (d < r * r && d < bestD) { best = ent; bestD = d; }
  }
  return best;
}

let prevFrame = performance.now();
let fpsAcc = 0, fpsFrames = 0, fps = 0;
let nextMapDraw = 0;
let nextLandscape = 0;

function sampleLandscape(s: GameScene) {
  const { x, z } = s.camera.target;
  const tile = Math.floor(z) * s.map.size + Math.floor(x);
  let place: Parameters<typeof sound.landscape>[1] = 'open';
  if (s.fog.exploredAt(x, z)) {
    if (s.map.terrain[tile] <= Terrain.Beach) place = 'shore';
    else if (s.map.forest[tile]) place = 'woods';
    for (const b of s.entities.buildings) {
      if (!b.seen || (b.rx - x) ** 2 + (b.rz - z) ** 2 > 64) continue;
      if (b.kind === EntityKind.Factory) { place = 'works'; break; }
      if (b.kind === EntityKind.City) place = 'town';
    }
  }
  sound.landscape(me?.age ?? 0, place);
}
let mapView: { x: number; y: number }[] | null = null;
const lastMapView = new Float64Array(8);
function cameraChanged(x: number, y: number, z: number, targetY: number, width: number, bottom: number, top: number, revision: number) {
  const v = lastMapView;
  if (v[0] === x && v[1] === y && v[2] === z && v[3] === targetY && v[4] === width && v[5] === bottom && v[6] === top && v[7] === revision) return false;
  v[0] = x; v[1] = y; v[2] = z; v[3] = targetY; v[4] = width; v[5] = bottom; v[6] = top; v[7] = revision;
  return true;
}
/** Market prices per lot of 100 (TRADE_RESOURCES order), from the last snapshot. */
let prices: number[] = TRADE_RESOURCES.map(() => BASE_PRICE);
/** Ruins (deposit indices) already collected. */
let ruinsTaken = new Set<number>();
/** Deposits by tile, for the map hover tip. */
let depositAt = new Map<number, number>();
let mapData: MapData | null = null;
let mapTip: HTMLElement | null = null;
let tipFor = -1, tipSince = 0;

const DEPOSIT_NAME: Partial<Record<DepositKind, string>> = {
  [DepositKind.Spices]: 'Spices', [DepositKind.Silk]: 'Silk', [DepositKind.Gems]: 'Gems', [DepositKind.Horses]: 'Horses',
};

/** What a map resource is and how to use it. */
function depositTip(i: number): { title: string; desc: string } | null {
  const d = mapData!.deposits[i];
  switch (d.kind) {
    case DepositKind.Ore: return { title: 'Ore', desc: 'Build a mine on it for endless metal: select a citizen and press E.' };
    case DepositKind.Oil: return { title: 'Oil', desc: 'From the Industrial Age, build an oil well on it (an oil platform at sea).' };
    case DepositKind.Fish: return { title: 'Fish', desc: 'Fishing boats from a dock gather food here.' };
    case DepositKind.Whale: return { title: 'Whales', desc: 'Fishing boats from a dock gather food and metal here.' };
    case DepositKind.Ruins: return ruinsTaken.has(i) ? null : { title: 'Ancient ruins', desc: 'The first land unit to reach them collects a bonus of your scarcest resource.' };
  }
  const income = RARE_INCOME[d.kind];
  if (!income) return null;
  const pays = Object.entries(income).map(([r, n]) => `${n} ${RESOURCE_LABEL[r as ResourceId].toLowerCase()}`).join(' and ');
  return { title: `${DEPOSIT_NAME[d.kind]} (rare resource)`, desc: `Pays ${pays} a minute while it lies inside your borders. Units cannot pick it up: build a city nearby or widen your borders.` };
}

/** Hovering a map resource for a moment shows what it is (not while placing or dragging). */
let tipChecked = 0;
function updateMapTip(now: number) {
  if (!mapData || !scene || now - tipChecked < 80) return;
  tipChecked = now;
  if (!mapTip) {
    mapTip = document.createElement('div');
    mapTip.className = 'tooltip map-tip';
    mapTip.innerHTML = '<div class="tt-head"><span class="tt-title"></span></div><div class="tt-desc"></div>';
    uiRoot.appendChild(mapTip);
  }
  const overCanvas = document.elementFromPoint(mouse.x, mouse.y) === scene.renderer.domElement;
  const p = overCanvas && placing === null ? scene.pickGround(mouse.x, mouse.y) : null;
  let found = -1;
  if (p && scene.fog.exploredAt(p.x, p.z)) {
    const S = mapData.size;
    for (let dy = -1; dy <= 1 && found < 0; dy++) for (let dx = -1; dx <= 1 && found < 0; dx++) {
      const tx = Math.floor(p.x) + dx, ty = Math.floor(p.z) + dy;
      if (tx >= 0 && ty >= 0 && tx < S && ty < S) found = depositAt.get(ty * S + tx) ?? -1;
    }
  }
  if (found !== tipFor) { tipFor = found; tipSince = now; mapTip.classList.remove('show'); return; }
  const tip = found >= 0 && now - tipSince > 400 ? depositTip(found) : null;
  if (!tip) { mapTip.classList.remove('show'); return; }
  mapTip.querySelector('.tt-title')!.textContent = tip.title;
  mapTip.querySelector('.tt-desc')!.textContent = tip.desc;
  mapTip.style.left = `${Math.min(window.innerWidth - 290, mouse.x + 16)}px`;
  mapTip.style.top = `${Math.max(40, mouse.y - 70)}px`;
  mapTip.classList.add('show');
}

function frame(now: number) {
  const dt = Math.min(0.1, (now - prevFrame) / 1000);
  prevFrame = now;
  const s = scene!;
  s.render(dt, now, 1000 / TICK_HZ);
  cityLabels?.update(s.camera.cam, s.entities.ents.values(), s.groundY, cityInfo, LOCAL);

  updateCursor();
  // Orders and camera input remain immediate. At this scale a map pixel spans about a tile.
  if (now >= nextMapDraw) {
    nextMapDraw = now + 1000 / 24;
    const { viewTop, viewBottom } = s.camera;
    const bottom = window.innerHeight - viewBottom;
    const right = window.innerWidth;
    const eye = s.camera.cam.position;
    // The minimap dots move independently of its camera outline.
    if (cameraChanged(eye.x, eye.y, eye.z, s.camera.target.y, right, bottom, viewTop, s.entities.revision)) {
      const corners = [s.pickGround(0, viewTop), s.pickGround(right, viewTop), s.pickGround(right, bottom), s.pickGround(0, bottom)];
      mapView = corners.every(Boolean) ? corners.map(p => ({ x: p!.x, y: p!.z })) : null;
    }
    minimap!.draw(s.entities.ents.values(), mapView, s.entities.selected);
  }

  updateMapTip(now);
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  hud!.debug.textContent = settings.get().showFps ? `${fps} fps · sim ${simMs.toFixed(1)} ms/tick · ${s.entities.ents.size} entities · tick ${lastTick} · hash ${lastHash.toString(16).padStart(8, '0')}` : '';
  sound.setListener(s.camera.target.x, s.camera.target.z, 70);
  if (now >= nextLandscape && !pauseMenu?.open) {
    nextLandscape = now + 650;
    sampleLandscape(s);
  }
  requestAnimationFrame(frame);
}

/** Save the latest completed match separately from manual games and Continue. */
function finishMatch(outcome: 'Win' | 'Loss' | 'Draw') {
  if (online) clearSeat();
  if (observing) return;
  if (!online) void markGameEnded();
  if (devStart) return;
  rememberMatch({ time: Date.now(), outcome, nation: nationOf(setup.players[LOCAL].nation).name,
    map: mapStyle(mapData!.type).name, seconds: lastTick / TICK_HZ, online: !!online, score: lastPlayers[LOCAL].score });
  worker?.postMessage({ t: 'save', mode: 'replay' } satisfies ToWorker);
}

async function storeSave(data: SaveData, mode?: 'auto' | 'replay') {
  const auto = mode === 'auto', replay = mode === 'replay';
  const seconds = Math.floor(data.tick / TICK_HZ);
  const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const nation = nationOf(data.setup.players[LOCAL].nation).name;
  const summary = `${nation} · ${data.setup.players.length} players · ${data.setup.mapType === RANDOM_MAP ? 'random map' : mapStyle(data.setup.mapType).name} · ${duration}`;
  const id = replay ? 'last-replay' : auto ? 'auto' : `save-${Date.now()}`;
  try {
    await writeSave({ id, replay, name: replay ? 'Last match' : auto ? 'Autosave' : `Saved game`, savedAt: Date.now(), tick: data.tick, auto, summary }, data);
    if (!auto && !replay) { await pruneSaves(); hud?.feed('Game saved'); }
  } catch (err) {
    hud?.feed('Could not save the game', 'warn');
    console.error(err);
  }
}

/** Start from a save: replay it in the worker, with a progress bar. */
async function loadGame(id: string, watch = false) {
  const data = await readSave(id);
  if (!data) return;
  sound.setMusic('game');
  setup = data.setup;
  LOCAL = data.localPlayer;
  replaying = observing = watch;
  backdrop?.dispose();
  backdrop = null;
  mainMenu?.destroy();
  mainMenu = null;
  showLoading('Loading');
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = onWorkerMessage;
  send({ t: 'load', data, watch });
}

let spectating = false;
/** Lift the fog for good (after defeat or at the end of the game). */
function spectate() {
  spectating = true;
  scene!.fog.enabled = false;
  minimap!.setFog(null);
}

function quitToMenu() {
  online?.close();
  online = null;
  if (seat) clearSeat();
  location.href = location.pathname;
}

/** Online: this browser's seat (for rejoining) and the latest turn the server has sent. */
let seat: Seat | null = null;
let lastTurn = 0;
let reconnecting = false;

/** A slim notice at the top of the screen (reconnecting, catching up); null hides it. */
let bannerEl: HTMLElement | null = null;
function setBanner(text: string | null) {
  if (!text) { bannerEl?.remove(); bannerEl = null; return; }
  if (!bannerEl) {
    bannerEl = document.createElement('div');
    bannerEl.className = 'net-banner';
    uiRoot.appendChild(bannerEl);
  }
  bannerEl.textContent = text;
}

/** Turns from the server go to the worker. */
function forwardResume(m: Extract<ServerMessage, { t: 'resume' }>) {
  lastTurn = Math.max(lastTurn, m.tick);
  worker?.postMessage({ t: 'resume', rebuild: m.reason === 'resync', from: m.from, tick: m.tick, turns: m.turns as unknown as [number, [number, Command][]][] } satisfies ToWorker);
}

/** Online: listen to the server for turns, players coming and going, and desyncs. */
function goOnline(client: NetClient) {
  online = client;
  client.on((m) => {
    switch (m.t) {
      case 'turn':
        lastTurn = Math.max(lastTurn, m.tick);
        worker?.postMessage({ t: 'turn', tick: m.tick, cmds: m.cmds as unknown as [number, Command][] } satisfies ToWorker);
        break;
      case 'resume':
        if (m.reason === 'resync') {
          setBanner('Repairing the game: players had got out of step…');
          hud?.feed('The game went out of step between players and is being rebuilt from the start. This takes a moment.', 'warn');
        }
        forwardResume(m);
        break;
      case 'away':
        hud?.feed(`${m.name} lost their connection. They have a minute to come back.`, 'warn');
        break;
      case 'back':
        hud?.feed(`${m.name} is back`, 'info');
        break;
      case 'left':
        hud?.feed(`${m.name} has left the game`, 'warn');
        break;
      case 'desync':
        hud?.feed('The game has gone out of step between players again and could not be repaired. Results from here on may differ.', 'danger');
        break;
      case 'chat':
        matchChat?.add(m.from, m.text);
        hud?.feed(`${m.from}: ${m.text}`, 'info');
        break;
    }
  });
  client.onClose(() => void reconnect());
}

/** The connection dropped mid-game: try to get the seat back for up to a minute, then give up. */
async function reconnect() {
  if (gameOver || reconnecting) return;
  online = null;
  if (!seat) {
    gameOver = true;
    showNotice('The connection to the server was lost. The game cannot continue.', 'Back to the main menu', quitToMenu);
    return;
  }
  reconnecting = true;
  setBanner('Connection lost. Reconnecting…');
  const until = Date.now() + 55_000;
  while (Date.now() < until && !gameOver) {
    try {
      const c = await NetClient.connect(seat.server, 5000);
      const answer = new Promise<'ok' | 'gone'>((resolve) => {
        const off = c.on((m) => {
          if (m.t === 'resume') { off(); resolve('ok'); }
          else if (m.t === 'error') { off(); resolve('gone'); }
        });
        setTimeout(() => resolve('gone'), 8000);
      });
      goOnline(c);
      c.send({ t: 'rejoin', code: seat.code, token: seat.token, from: lastTurn });
      if ((await answer) === 'ok') {
        reconnecting = false;
        setBanner(null);
        hud?.feed('Reconnected', 'info');
        return;
      }
      c.close();
      online = null;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  reconnecting = false;
  setBanner(null);
  if (gameOver) return;
  gameOver = true;
  clearSeat();
  showNotice('The connection to the server was lost and the game could not be rejoined.', 'Back to the main menu', quitToMenu);
}

/** A blocking message with one button (connection lost and the like). */
function showNotice(text: string, button: string, onClick: () => void) {
  const root = document.createElement('div');
  root.className = 'overlay show';
  root.innerHTML = `<div class="dialog"><h2 class="dialog-title">Disconnected</h2><p class="dialog-text"></p><div class="dialog-actions"><button class="btn primary"><span></span></button></div></div>`;
  root.querySelector('.dialog-text')!.textContent = text;
  root.querySelector('button span')!.textContent = button;
  root.querySelector('button')!.addEventListener('click', onClick);
  uiRoot.appendChild(root);
}

/** `net`: an online game, with this browser's seat, and the turns so far when rejoining. */
function startGame(s: GameSetup, net?: { client: NetClient; you: number; seat: Seat; resume?: Extract<ServerMessage, { t: 'resume' }> }) {
  setup = s;
  const observer = s.observerSlot ?? -1;
  observing = !!net && net.you === observer;
  LOCAL = !net || observing ? 0 : net.you - (observer >= 0 && net.you > observer ? 1 : 0);
  if (net) {
    seat = net.seat;
    saveSeat({ ...net.seat, at: Date.now() });
    goOnline(net.client);
  }
  sound.setMusic('game');
  backdrop?.dispose();
  backdrop = null;
  mainMenu?.destroy();
  mainMenu = null;
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = onWorkerMessage;
  send({ t: 'init', setup, localPlayer: LOCAL, online: !!net });
  if (net?.resume) {
    setBanner('Rejoining: catching up with the game…');
    forwardResume(net.resume);
  }
}

for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, () => sound.unlock(), { capture: true });
document.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('button')) sound.play('click'); }, { capture: true });

let simMs = 0;
let mainMenu: MainMenu | null = null;
let backdrop: Backdrop | null = null;
if (devStart) {
  document.getElementById('intro-poster')?.remove();
  startGame({ ...setup, seed: Number(params.get('seed') ?? 1 + Math.floor(Math.random() * 1e6)) });
} else {
  backdrop = new Backdrop(assetsLoading);
  menuLoadBar();
  sound.setMusic('menu');
  mainMenu = new MainMenu(uiRoot, (s) => startGame(s), (id, watch) => void loadGame(id, watch), listSaves, (s, net) => startGame(s, net));
}

// Dev-only handle for debugging in the browser console.
if (import.meta.env.DEV) (window as unknown as { __game: unknown }).__game = { scene: () => scene, backdrop: () => backdrop, queues: () => queues, send, me: () => me, stats: () => ({ fps, simMs }) };

// Offline play: register the service worker in production builds only (dev uses hot reload).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
  // A new version of the offline support has taken over (an update was deployed):
  // reload once to show the new version, but only from the menu, never mid-game.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !worker) location.reload();
  });
}
