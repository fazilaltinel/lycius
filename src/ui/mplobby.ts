import { OBJECTIVES, Objective } from '../data/treaties';
import { Chat } from './chat';
import { AGES } from '../data/ages';
import { MAP_STYLES, mapStyle, RANDOM_MAP } from '../data/maps';
import { NATIONS, nationId, nationOf } from '../data/nations';
import { PLAYER_COLORS } from '../data/players';
import { MapSize } from '../data/terrain';
import { StartResources } from '../data/resources';
import { NetClient } from '../net/client';
import { OpenGame, ServerMessage, SlotInfo } from '../net/protocol';
import { clearSeat, loadSeat, Seat } from '../net/seat';
import { Difficulty, GameSetup } from '../sim/world';
import { el, segmented, select } from './controls';
import { flagSvg } from './flags';
import { ICONS } from './icons';
import { MapPreview } from './mappreview';
import { settings } from './settings';
import { SUPPORT_URL } from '../data/project';

type Room = Extract<ServerMessage, { t: 'room' }>;

/** The lobby settings the host chooses (sent to everyone as they are). */
interface RoomSettings {
  mapType: string;
  mapSize: MapSize;
  startResources: StartResources;
  startAge: number;
  mapVisibility: 'normal' | 'explored' | 'revealed';
  observer: number;
  objective: Objective;
  timeLimit: number;
  nukesAfter: number;
  peaceMinutes: number;
  elimination: 'standard' | 'sudden' | 'cities';
  seed: number;
}

/** How a nation falls (lobby "Elimination"). */
export const ELIMINATION_OPTIONS: [string, string][] = [['standard', 'Capital'], ['sudden', 'Sudden death'], ['cities', 'All cities']];

/** What each elimination rule means (the options' tooltips). */
const ELIMINATION_HELP: Record<string, string> = {
  standard: 'Capture a nation\'s capital and it has 3:00 to win it back. If it cannot, the nation falls and its other cities become yours. Capitals can be captured but never razed.',
  sudden: 'A nation falls the moment its capital is captured, and its other cities become the captor\'s. Capitals can be captured but never razed.',
  cities: 'A nation falls only when every one of its cities has been captured or razed.',
};

/** The Elimination choice; hovering an option says what it means. */
export function eliminationPick(value: string, onChange: (v: string) => void): HTMLElement {
  const seg = segmented(ELIMINATION_OPTIONS, value, onChange);
  seg.querySelectorAll('button').forEach((b, i) => ((b as HTMLButtonElement).title = ELIMINATION_HELP[ELIMINATION_OPTIONS[i][0]] ?? ''));
  return seg;
}

/** The "No attacks" choices: minutes of peace from the start. */
export const PEACE_OPTIONS: [string, string][] = [['0', 'Off'], ['5', 'First 5 min'], ['10', 'First 10 min'], ['20', 'First 20 min']];

const DEFAULTS: RoomSettings = {
  mapType: 'anatolian-plateau', mapSize: 'medium', startResources: 'deathmatch', startAge: 0,
  mapVisibility: 'normal', observer: -1, objective: 'off', timeLimit: 0, nukesAfter: 20, peaceMinutes: 0, elimination: 'standard', seed: 1,
};

const pick = <T extends string | number>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);

/**
 * The host's settings, checked. Every player runs this on the same input, so
 * a bad value from a modified game becomes the same safe value everywhere.
 */
export function roomSettings(raw: Record<string, unknown>): RoomSettings {
  return {
    mapType: pick(raw.mapType, [RANDOM_MAP, ...MAP_STYLES.map((m) => m.id)], DEFAULTS.mapType),
    mapSize: pick(raw.mapSize, ['small', 'medium', 'large'] as const, DEFAULTS.mapSize),
    startResources: pick(raw.startResources, ['normal', 'high', 'deathmatch'] as const, DEFAULTS.startResources),
    startAge: pick(raw.startAge, [0, 1, 2, 3, 4, 5, 6, 7], 0),
    mapVisibility: pick(raw.mapVisibility, ['normal', 'explored', 'revealed'] as const, 'normal'),
    observer: pick(raw.observer, [0, 1, 2, 3] as const, -1),
    objective: pick(raw.objective, ['off', 'dominion', 'wonders'] as const, 'off'),
    timeLimit: pick(raw.timeLimit, [0, 30, 45, 60, 90], 0),
    nukesAfter: pick(raw.nukesAfter, [20, 40, 0, -1], 20),
    elimination: pick(raw.elimination, ['standard', 'sudden', 'cities'] as const, 'standard'),
    peaceMinutes: pick(raw.peaceMinutes, [0, 5, 10, 20], 0),
    seed: typeof raw.seed === 'number' && Number.isInteger(raw.seed) && raw.seed > 0 && raw.seed < 1e9 ? raw.seed : 1,
  };
}

/** Resolve unassigned seats in room order, reserving every explicit choice first. */
function roomNations(slots: SlotInfo[]) {
  const used = new Set(slots.map(s => s.nation));
  return slots.map(s => {
    if (s.nation) return nationId(s.nation);
    const id = (NATIONS.find(n => !used.has(n.id)) ?? NATIONS[0]).id;
    used.add(id);
    return id;
  });
}

/** The game setup for a started online game: the same on every machine. */
export function setupFromRoom(slots: SlotInfo[], raw: Record<string, unknown>): GameSetup {
  const st = roomSettings(raw);
  const nations = roomNations(slots);
  const active = slots.filter((_, i) => i !== st.observer);
  const watching = slots[st.observer]?.kind === 'human' && new Set(active.map(s => s.team)).size >= 2;
  return {
    observerSlot: watching ? st.observer : undefined,
    seed: st.seed,
    mapType: st.mapType,
    mapSize: st.mapSize,
    startResources: st.startResources,
    objective: st.objective,
    timeLimit: st.timeLimit || undefined,
    startAge: st.startAge || undefined,
    mapVisibility: st.mapVisibility,
    nukesAfter: st.nukesAfter,
    elimination: st.elimination,
    peaceMinutes: st.peaceMinutes || undefined,
    players: (watching ? active : slots).map((s) => ({
      name: s.name,
      nation: nations[slots.indexOf(s)],
      color: ((s.color % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length,
      team: Math.max(1, Math.min(4, s.team)),
      ai: s.kind === 'ai',
      difficulty: s.kind === 'ai' ? pick(s.difficulty, ['easy', 'moderate', 'hard', 'tough'] as const, 'moderate') : undefined,
    })),
  };
}

const AMOUNT = ['scarce', 'uncommon', 'average', 'plenty'];

/**
 * Multiplayer screens inside the main menu panel: connect (name, create or
 * join by code), then the room (players, settings, ready and start).
 */
export class MultiplayerScreen {
  private client: NetClient | null = null;
  private room: Room | null = null;
  private chat = new Chat(text => this.client?.send({ t: 'chat', text }));
  private preview = new MapPreview();
  private error = '';
  /** The server can't take players right now (or can't be reached): show the friendly notice. */
  private unavailable = false;
  private busy = false;
  private codeInput = '';
  /** Stop listening to the connection (when the game takes it over). */
  private unlisten: (() => void)[] = [];
  /** Our seat in the room we are in (saved when the game starts, for rejoining). */
  private seat: Seat | null = null;
  /** Rejoining a running game: waiting for the server's `resume`. */
  private rejoining: Seat | null = null;
  /** Lobbies waiting for players, and the list's element (updated in place). */
  private games: OpenGame[] | null = null;
  private gamesEl: HTMLElement | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;

  constructor(
    private panel: HTMLElement,
    private onBack: () => void,
    private onStart: (setup: GameSetup, net: { client: NetClient; you: number; seat: Seat; resume?: Extract<ServerMessage, { t: 'resume' }> }) => void,
  ) {
    this.render();
    // The list of open games: fetched now and every five seconds while this screen is open.
    void this.refreshGames();
    this.poll = setInterval(() => { if (!this.room) void this.refreshGames(); }, 5000);
  }

  private stopPolling() {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
  }

  private leave() {
    this.stopPolling();
    this.client?.close();
    this.client = null;
    this.room = null;
    this.preview.dispose();
    this.onBack();
  }

  // ------------------------------------------------------------ connecting

  /** The connection, opened if needed. */
  private async ensureClient(server = settings.get().server): Promise<NetClient> {
    if (this.client) return this.client;
    const c = await NetClient.connect(server);
    this.client = c;
    this.unlisten = [
      c.on((m) => this.onMessage(m)),
      c.onClose((why) => { this.client = null; this.room = null; this.error = why; this.render(); }),
    ];
    return c;
  }

  private async refreshGames() {
    if (this.busy || this.room) return;
    try {
      (await this.ensureClient()).send({ t: 'list' });
      if (this.unavailable) { this.unavailable = false; this.error = ''; this.render(); }
    } catch (e) {
      if (!this.unavailable) { this.unavailable = true; this.error = (e as Error).message; this.render(); }
    }
  }

  private async connectAnd(action: (c: NetClient) => void, needName = true, server?: string) {
    this.unavailable = false;
    const name = settings.get().playerName.trim();
    if (needName && !name) { this.error = 'Enter your name first.'; this.render(); return; }
    this.busy = true;
    this.error = '';
    this.render();
    try {
      action(await this.ensureClient(server));
    } catch (e) {
      this.client = null;
      this.error = (e as Error).message;
      this.unavailable = true;
    }
    this.busy = false;
    this.render();
  }

  /** Rejoin the online game this browser was in (after a reload or a lost connection). */
  private rejoin(seat: Seat) {
    this.rejoining = seat;
    void this.connectAnd((c) => c.send({ t: 'rejoin', code: seat.code, token: seat.token, from: 0 }), false, seat.server);
  }

  private handOver(): NetClient {
    const client = this.client!;
    this.client = null; // the game owns the connection now
    for (const off of this.unlisten) off();
    this.stopPolling();
    this.preview.dispose();
    return client;
  }

  private onMessage(m: ServerMessage) {
    switch (m.t) {
      case 'room': {
        const first = !this.room;
        this.room = m;
        this.error = '';
        // Joining: take a nation nobody else has.
        if (first && !m.slots[m.you].nation) {
          const nation = roomNations(m.slots)[m.you];
          this.client?.send({ t: 'slot', nation, color: this.freeColor(m, nationOf(nation).colorIndex, m.you) });
        }
        // Creating: share the default settings with a fresh map seed.
        if (first && m.host === m.you && !Object.keys(m.settings).length) {
          this.client?.send({ t: 'settings', settings: { ...DEFAULTS, seed: 1 + Math.floor(Math.random() * 999_999) } as unknown as Record<string, unknown> });
        }
        this.render();
        break;
      }
      case 'chat':
        this.chat.add(m.from, m.text);
        break;
      case 'seat':
        this.seat = { server: settings.get().server, code: m.code, token: m.token, at: Date.now() };
        break;
      case 'games':
        this.games = m.games;
        this.renderGames();
        break;
      case 'start': {
        const seat = this.seat!;
        this.onStart(setupFromRoom(m.slots, m.settings), { client: this.handOver(), you: m.you, seat });
        break;
      }
      case 'resume': {
        const seat = this.rejoining;
        if (!seat) break;
        this.rejoining = null;
        this.onStart(setupFromRoom(m.slots, m.settings), { client: this.handOver(), you: m.you, seat, resume: m });
        break;
      }
      case 'error':
        if (m.code === 'no-seat') {
          clearSeat();
          this.rejoining = null;
          this.error = 'That game is no longer running.';
        } else {
          this.error = m.message;
        }
        if (m.code === 'unavailable') this.unavailable = true;
        this.render();
        break;
    }
  }

  private freeColor(r: Room, want: number, self: number): number {
    const used = new Set(r.slots.filter((_, i) => i !== self).map((s) => s.color));
    if (!used.has(want)) return want;
    return [...PLAYER_COLORS.keys()].find((c) => !used.has(c)) ?? want;
  }

  // ------------------------------------------------------------ screens

  private render() {
    if (this.room) this.renderRoom(this.room);
    else this.renderConnect();
  }

  private head(title: string) {
    const head = el('div', 'lobby-head');
    const back = el('button', 'btn ghost', `${ICONS.back}<span>${this.room ? 'Leave' : 'Back'}</span>`);
    back.addEventListener('click', () => this.leave());
    head.append(el('h2', 'lobby-title', title), back);
    return head;
  }

  private renderConnect() {
    const p = this.panel;
    p.className = 'menu-panel lobby';
    p.innerHTML = '';
    p.appendChild(this.head('Multiplayer'));
    const sec = el('section', 'lobby-sec');
    const grid = el('div', 'settings');
    const name = el('input', 'input') as HTMLInputElement;
    name.value = settings.get().playerName;
    name.maxLength = 20;
    name.placeholder = 'Your name';
    name.addEventListener('input', () => settings.set({ playerName: name.value.trim() }));
    grid.append(el('span', 'set-label', 'Your name'), name);
    sec.appendChild(grid);
    p.appendChild(sec);

    // An online game this browser left (reload, lost connection) may still be running.
    const seat = loadSeat();
    if (seat) {
      const back = el('section', 'lobby-sec mp-rejoin');
      back.appendChild(el('div', 'label', 'Your game'));
      back.appendChild(el('p', 'mp-help', `Your online game <b>${seat.code}</b> may still be running. If you left less than a minute ago, you can go back to it.`));
      const btn = el('button', 'btn primary', '<span>Rejoin the game</span>') as HTMLButtonElement;
      btn.disabled = this.busy;
      btn.addEventListener('click', () => this.rejoin(seat));
      const forget = el('button', 'btn ghost small', '<span>Forget it</span>');
      forget.addEventListener('click', () => { clearSeat(); this.render(); });
      const row = el('div', 'mp-join');
      row.append(btn, forget);
      back.appendChild(row);
      p.appendChild(back);
    }

    const open = el('section', 'lobby-sec');
    open.appendChild(el('div', 'label', 'Open games'));
    this.gamesEl = el('div', 'mp-games');
    open.appendChild(this.gamesEl);
    this.renderGames();
    p.appendChild(open);

    const create = el('section', 'lobby-sec');
    create.appendChild(el('div', 'label', 'New game'));
    create.appendChild(el('p', 'mp-help', 'Start a game and share its code with your friends.'));
    const createBtn = el('button', 'btn primary', '<span>Create a game</span>') as HTMLButtonElement;
    createBtn.disabled = this.busy;
    createBtn.addEventListener('click', () => void this.connectAnd((c) => c.send({ t: 'create', name: settings.get().playerName })));
    create.appendChild(createBtn);
    p.appendChild(create);

    const join = el('section', 'lobby-sec');
    join.appendChild(el('div', 'label', 'Join a game'));
    join.appendChild(el('p', 'mp-help', 'Enter the code a friend gave you.'));
    const row = el('div', 'mp-join');
    const code = el('input', 'input mp-code') as HTMLInputElement;
    code.maxLength = 5;
    code.placeholder = 'CODE';
    code.value = this.codeInput;
    code.spellcheck = false;
    code.addEventListener('input', () => { code.value = code.value.toUpperCase(); this.codeInput = code.value; });
    const joinBtn = el('button', 'btn', '<span>Join</span>') as HTMLButtonElement;
    joinBtn.disabled = this.busy;
    const doJoin = () => {
      if (code.value.length < 5) { this.error = 'Codes have five letters.'; this.render(); return; }
      void this.connectAnd((c) => c.send({ t: 'join', code: code.value, name: settings.get().playerName }));
    };
    joinBtn.addEventListener('click', doJoin);
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
    row.append(code, joinBtn);
    join.appendChild(row);
    p.appendChild(join);

    if (this.unavailable && !this.busy) {
      // The server is at capacity, down, or unreachable: say so plainly, without technical detail up front.
      const note = el('section', 'lobby-sec mp-unavailable');
      note.appendChild(el('div', 'mp-unavailable-title', 'Online play is not available at the moment'));
      note.appendChild(el('p', 'mp-help', 'Please try again later. You can still play against the computer in Skirmish.'));
      if (SUPPORT_URL) {
        const a = el('a', 'btn ghost small', '<span>Support Lycius</span>') as HTMLAnchorElement;
        a.href = SUPPORT_URL;
        a.target = '_blank';
        a.rel = 'noopener';
        note.appendChild(a);
      }
      p.insertBefore(note, p.children[1]);
    }
    const foot = el('div', 'lobby-foot');
    const server = `Server: ${settings.get().server.replace(/^wss?:\/\//, '').replace(/\/ws$/, '')}. You can change it in Settings.`;
    foot.append(el('span', this.error && !this.unavailable ? 'mp-error' : 'muted', this.busy ? 'Connecting…' : this.unavailable ? `${this.error} ${server}` : this.error || server));
    p.appendChild(foot);
  }

  /** The list of open games, updated in place (so typing in the fields above is not interrupted). */
  private renderGames() {
    const box = this.gamesEl;
    if (!box) return;
    box.innerHTML = '';
    if (this.games === null) { box.appendChild(el('p', 'mp-help', this.unavailable ? 'Not available right now.' : 'Looking for games…')); return; }
    if (!this.games.length) { box.appendChild(el('p', 'mp-help', 'No open games right now. Create one, or join a friend with their code.')); return; }
    for (const g of this.games) {
      const st = roomSettings({ mapType: g.mapType, mapSize: g.mapSize, startAge: g.startAge });
      const map = st.mapType === RANDOM_MAP ? 'Random map' : mapStyle(st.mapType).name;
      const row = el('div', 'mp-game');
      const info = el('div', 'mp-game-info');
      info.append(el('b', '', ''), el('span', '', `${map} · ${st.mapSize[0].toUpperCase()}${st.mapSize.slice(1)} · ${AGES[st.startAge].name}`));
      info.firstChild!.textContent = `${g.host}'s game`;
      const count = el('span', 'mp-game-count', `${g.players}/${g.max}`);
      const join = el('button', 'btn small', '<span>Join</span>') as HTMLButtonElement;
      join.disabled = this.busy;
      join.addEventListener('click', () => void this.connectAnd((c) => c.send({ t: 'join', code: g.code, name: settings.get().playerName })));
      row.append(info, count, join);
      box.appendChild(row);
    }
  }

  private renderRoom(r: Room) {
    const p = this.panel;
    const c = this.client!;
    const isHost = r.host === r.you;
    const st = roomSettings(r.settings);
    p.className = 'menu-panel lobby setup';
    p.innerHTML = '';
    const head = this.head('Online game');
    const codeBox = el('button', 'mp-room-code', `<span>Code</span><b>${r.code}</b>`);
    codeBox.title = 'Copy the code to share it';
    codeBox.addEventListener('click', () => {
      void navigator.clipboard?.writeText(r.code);
      codeBox.querySelector('span')!.textContent = 'Copied';
    });
    head.insertBefore(codeBox, head.lastChild);
    p.appendChild(head);

    // Players
    const sec = el('section', 'lobby-sec');
    sec.appendChild(el('div', 'label', 'Players'));
    const table = el('div', 'slots');
    table.appendChild(el('div', 'slot hdr', '<span></span><span>Player</span><span>Nation</span><span>Team</span><span>Status</span><span></span>'));
    const nations = roomNations(r.slots);
    r.slots.forEach((s, i) => {
      const mine = i === r.you;
      const observer = i === st.observer;
      const canEdit = !observer && (mine || (isHost && s.kind === 'ai'));
      const sendSlot = (patch: { nation?: string; color?: number; team?: number; difficulty?: string }) =>
        s.kind === 'ai' ? c.send({ t: 'aiSlot', index: i, ...patch }) : c.send({ t: 'slot', ...patch });
      const row = el('div', 'slot' + (mine ? ' mine' : ''));
      const sw = el('span', 'swatch');
      sw.style.background = PLAYER_COLORS[((s.color % PLAYER_COLORS.length) + PLAYER_COLORS.length) % PLAYER_COLORS.length].tint;
      if (canEdit) {
        sw.title = 'Change colour';
        sw.addEventListener('click', () => {
          const used = new Set(r.slots.filter((_, k) => k !== i).map((o) => o.color));
          for (let k = 1; k <= PLAYER_COLORS.length; k++) {
            const n = (s.color + k) % PLAYER_COLORS.length;
            if (!used.has(n)) { sendSlot({ color: n }); break; }
          }
        });
      }
      const name = el('span', 'slot-name');
      name.textContent = s.name;
      if (i === r.host) name.append(' ', el('em', '', 'host'));
      if (mine) name.append(' ', el('em', '', 'you'));
      const nation = el('span', 'slot-nation');
      const nat = nations[i];
      nation.innerHTML = flagSvg(nat);
      const natSel = select(NATIONS.map((n) => [n.id, n.name]), nat, (v) => sendSlot({ nation: v, color: this.freeColor(r, nationOf(v).colorIndex, i) }));
      natSel.disabled = !canEdit;
      nation.appendChild(natSel);
      const team = select([1, 2, 3, 4].map((t) => [String(t), `Team ${t}`]), String(s.team), (v) => sendSlot({ team: Number(v) }));
      team.disabled = !canEdit;
      let status: HTMLElement;
      if (s.kind === 'ai') {
        const d = select([['easy', 'Easy'], ['moderate', 'Moderate'], ['hard', 'Hard'], ['tough', 'Tough']], s.difficulty ?? 'moderate', (v) => sendSlot({ difficulty: v as Difficulty }));
        d.disabled = !isHost;
        status = d;
      } else {
        status = el('span', s.ready || i === r.host ? 'mp-ready' : 'muted', i === r.host ? 'Host' : s.ready ? 'Ready' : 'Not ready');
      }
      const rm = el('button', 'icon-btn', ICONS.close);
      rm.title = 'Remove';
      if (!(isHost && s.kind === 'ai')) rm.style.visibility = 'hidden';
      rm.addEventListener('click', () => c.send({ t: 'removeSlot', index: i }));
      if (observer) {
        nation.textContent = 'Spectator';
        team.style.visibility = 'hidden';
      }
      row.append(sw, name, nation, team, status, rm);
      table.appendChild(row);
    });
    sec.appendChild(table);
    const tools = el('div', 'mp-room-tools');
    if (isHost && r.slots.length < 4) {
      const add = el('button', 'btn ghost small', `${ICONS.pop}<span>Add computer player</span>`);
      add.addEventListener('click', () => c.send({ t: 'addAi' }));
      tools.appendChild(add);
    }
    if (isHost) {
      const who = segmented([['open', 'Listed in open games'], ['invite', 'Invite only (code)']], r.listed ? 'open' : 'invite', (v) => c.send({ t: 'listed', listed: v === 'open' }));
      tools.appendChild(who);
    } else {
      tools.appendChild(el('span', 'muted', r.listed ? 'Listed in open games' : 'Invite only'));
    }
    sec.append(tools, this.chat.root);
    p.appendChild(sec);

    // Settings: the host chooses; everyone sees them.
    const set = el('section', 'lobby-sec');
    set.appendChild(el('div', 'label', isHost ? 'Game' : 'Game (chosen by the host)'));
    const grid = el('div', 'settings' + (isHost ? '' : ' readonly'));
    const row = (label: string, ctrl: HTMLElement) => grid.append(el('span', 'set-label', label), ctrl);
    const change = (patch: Partial<RoomSettings>) => c.send({ t: 'settings', settings: { ...st, ...patch } as unknown as Record<string, unknown> });
    row('Host role', segmented([['play', 'Play'], ['watch', 'Spectate']], st.observer < 0 ? 'play' : 'watch',
      v => change({ observer: v === 'watch' ? r.host : -1 })));
    const style = st.mapType === RANDOM_MAP ? null : mapStyle(st.mapType);
    const mapCell = el('div', 'map-pick');
    mapCell.append(
      select([[RANDOM_MAP, 'Random map'], ...MAP_STYLES.map((m) => [m.id, m.name] as [string, string])], st.mapType, (v) => change({ mapType: v })),
      el('div', 'map-blurb', style
        ? `${style.blurb}<span class="map-res">Timber ${AMOUNT[style.timber]} · Metal ${AMOUNT[style.metal]} · Oil ${AMOUNT[style.oil]} · Rare goods ${AMOUNT[style.rares]}</span>`
        : 'One of the seventeen map styles, chosen when the game starts.'),
    );
    row('Map', mapCell);
    row('Size', segmented([['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], st.mapSize, (v) => change({ mapSize: v as MapSize })));
    row('Start', segmented([['normal', 'Normal'], ['high', 'High'], ['deathmatch', 'Deathmatch']], st.startResources, (v) => change({ startResources: v as StartResources })));
    row('Start age', select(AGES.map((a, i) => [String(i), `${a.short} · ${a.name}`]), String(st.startAge), (v) => change({ startAge: Number(v) })));
    row('Map view', segmented([['normal', 'Fog of war'], ['explored', 'Explored'], ['revealed', 'Revealed']], st.mapVisibility, (v) => change({ mapVisibility: v as RoomSettings['mapVisibility'] })));
    row('No attacks', segmented(PEACE_OPTIONS, String(st.peaceMinutes), (v) => change({ peaceMinutes: Number(v) })));
    row('Elimination', eliminationPick(st.elimination, (v) => change({ elimination: v as RoomSettings['elimination'] })));
    row('Nuclear weapons', segmented([['20', 'After 20 min'], ['40', 'After 40 min'], ['0', 'Anytime'], ['-1', 'Off']], String(st.nukesAfter), (v) => change({ nukesAfter: Number(v) })));
    row('Extra victory', segmented(OBJECTIVES, st.objective, (v) => change({ objective: v as Objective })));
    row('Time limit', segmented([['0', 'None'], ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['90', '90 min']], String(st.timeLimit), (v) => change({ timeLimit: Number(v) })));
    if (!isHost) grid.querySelectorAll('select, button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    set.appendChild(grid);
    const preview = el('section', 'lobby-sec terrain-preview');
    preview.append(el('div', 'label', 'Map preview'), this.preview.el);
    p.append(set, preview);
    const active = r.slots.filter((_, i) => i !== st.observer);
    this.preview.show(st.mapType === RANDOM_MAP || active.length < 2 ? null : { seed: st.seed, size: st.mapSize, type: st.mapType, players: active.length, teams: active.map(s => s.team) });

    // Ready and start
    const humans = r.slots.filter((s) => s.kind === 'human');
    const teams = new Set(active.map((s) => s.team));
    const waiting = humans.filter((s, k) => !s.ready && r.slots.indexOf(s) !== r.host && k >= 0);
    const reason = humans.length < 2 ? 'Waiting for another player to join. Share the code.'
      : st.observer >= 0 && st.observer !== r.host ? 'Choose the host role again.'
      : active.length < 2 ? 'Spectating requires two active nations. Add a computer or invite another player.'
      : teams.size < 2 ? 'Put at least one player on another team.'
      : waiting.length ? `Waiting for ${waiting.map((s) => s.name).join(', ')} to be ready.` : '';
    const foot = el('div', 'lobby-foot');
    const notice = el('span', this.error ? 'mp-error' : 'muted');
    notice.textContent = this.error || reason || (st.observer >= 0 ? 'The host watches the full map.' : 'All players ready.');
    foot.append(notice);
    if (isHost) {
      const start = el('button', 'btn primary', '<span>Start game</span>') as HTMLButtonElement;
      start.disabled = !!reason;
      start.addEventListener('click', () => c.send({ t: 'start' }));
      foot.appendChild(start);
    } else {
      const me = r.slots[r.you];
      const ready = el('button', me.ready ? 'btn' : 'btn primary', `<span>${me.ready ? 'Not ready' : 'Ready'}</span>`);
      ready.addEventListener('click', () => c.send({ t: 'ready', ready: !me.ready }));
      foot.appendChild(ready);
    }
    p.appendChild(foot);
  }
}
