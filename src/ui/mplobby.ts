import { AGES } from '../data/ages';
import { MAP_STYLES, mapStyle, RANDOM_MAP } from '../data/maps';
import { NATIONS, nationId, nationOf } from '../data/nations';
import { PLAYER_COLORS } from '../data/players';
import { MapSize } from '../data/terrain';
import { StartResources } from '../data/resources';
import { NetClient } from '../net/client';
import { ServerMessage, SlotInfo } from '../net/protocol';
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
  timeLimit: number;
  nukesAfter: number;
  seed: number;
}

const DEFAULTS: RoomSettings = {
  mapType: 'anatolian-plateau', mapSize: 'medium', startResources: 'deathmatch', startAge: 0,
  mapVisibility: 'normal', timeLimit: 0, nukesAfter: 20, seed: 1,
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
    timeLimit: pick(raw.timeLimit, [0, 30, 45, 60, 90], 0),
    nukesAfter: pick(raw.nukesAfter, [20, 40, 0, -1], 20),
    seed: typeof raw.seed === 'number' && Number.isInteger(raw.seed) && raw.seed > 0 && raw.seed < 1e9 ? raw.seed : 1,
  };
}

/** The game setup for a started online game: the same on every machine. */
export function setupFromRoom(slots: SlotInfo[], raw: Record<string, unknown>): GameSetup {
  const st = roomSettings(raw);
  return {
    seed: st.seed,
    mapType: st.mapType,
    mapSize: st.mapSize,
    startResources: st.startResources,
    timeLimit: st.timeLimit || undefined,
    startAge: st.startAge || undefined,
    mapVisibility: st.mapVisibility,
    nukesAfter: st.nukesAfter,
    players: slots.map((s, i) => ({
      name: s.name,
      nation: nationId(s.nation || NATIONS[i % NATIONS.length].id),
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
  private preview = new MapPreview();
  private error = '';
  /** The server can't take players right now (or can't be reached): show the friendly notice. */
  private unavailable = false;
  private busy = false;
  private codeInput = '';
  /** Stop listening to the connection (when the game takes it over). */
  private unlisten: (() => void)[] = [];

  constructor(
    private panel: HTMLElement,
    private onBack: () => void,
    private onStart: (setup: GameSetup, net: { client: NetClient; you: number }) => void,
  ) {
    this.render();
  }

  private leave() {
    this.client?.close();
    this.client = null;
    this.room = null;
    this.preview.dispose();
    this.onBack();
  }

  // ------------------------------------------------------------ connecting

  private async connectAnd(action: (c: NetClient) => void) {
    this.unavailable = false;
    const name = settings.get().playerName.trim();
    if (!name) { this.error = 'Enter your name first.'; this.render(); return; }
    this.busy = true;
    this.error = '';
    this.render();
    try {
      if (!this.client) {
        const c = await NetClient.connect(settings.get().server);
        this.client = c;
        this.unlisten = [
          c.on((m) => this.onMessage(m)),
          c.onClose((why) => { this.client = null; this.room = null; this.error = why; this.render(); }),
        ];
      }
      action(this.client);
    } catch (e) {
      this.client = null;
      this.error = (e as Error).message;
      this.unavailable = true;
    }
    this.busy = false;
    this.render();
  }

  private onMessage(m: ServerMessage) {
    switch (m.t) {
      case 'room': {
        const first = !this.room;
        this.room = m;
        this.error = '';
        // Joining: take a nation nobody else has.
        if (first && !m.slots[m.you].nation) {
          const taken = new Set(m.slots.map((s) => s.nation));
          const nation = (NATIONS.find((n) => !taken.has(n.id)) ?? NATIONS[0]).id;
          this.client?.send({ t: 'slot', nation, color: this.freeColor(m, nationOf(nation).colorIndex, m.you) });
        }
        // Creating: share the default settings with a fresh map seed.
        if (first && m.host === m.you && !Object.keys(m.settings).length) {
          this.client?.send({ t: 'settings', settings: { ...DEFAULTS, seed: 1 + Math.floor(Math.random() * 999_999) } as unknown as Record<string, unknown> });
        }
        this.render();
        break;
      }
      case 'start': {
        const client = this.client!;
        this.client = null; // the game owns the connection now
        for (const off of this.unlisten) off();
        this.preview.dispose();
        this.onStart(setupFromRoom(m.slots, m.settings), { client, you: m.you });
        break;
      }
      case 'error':
        this.error = m.message;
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

  private renderRoom(r: Room) {
    const p = this.panel;
    const c = this.client!;
    const isHost = r.host === r.you;
    const st = roomSettings(r.settings);
    p.className = 'menu-panel lobby';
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
    r.slots.forEach((s, i) => {
      const mine = i === r.you;
      const canEdit = mine || (isHost && s.kind === 'ai');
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
      const label = `${s.name}${i === r.host ? ' <em>host</em>' : ''}${mine ? ' <em>you</em>' : ''}`;
      const name = el('span', 'slot-name', label);
      const nation = el('span', 'slot-nation');
      const nat = nationId(s.nation || NATIONS[i % NATIONS.length].id);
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
      const rm = el('button', 'icon-btn', ICONS.stop);
      rm.title = 'Remove';
      if (!(isHost && s.kind === 'ai')) rm.style.visibility = 'hidden';
      rm.addEventListener('click', () => c.send({ t: 'removeSlot', index: i }));
      row.append(sw, name, nation, team, status, rm);
      table.appendChild(row);
    });
    sec.appendChild(table);
    if (isHost && r.slots.length < 4) {
      const add = el('button', 'btn ghost small', `${ICONS.pop}<span>Add computer player</span>`);
      add.addEventListener('click', () => c.send({ t: 'addAi' }));
      sec.appendChild(add);
    }
    p.appendChild(sec);

    // Settings: the host chooses; everyone sees them.
    const set = el('section', 'lobby-sec');
    set.appendChild(el('div', 'label', isHost ? 'Game' : 'Game (chosen by the host)'));
    const grid = el('div', 'settings' + (isHost ? '' : ' readonly'));
    const row = (label: string, ctrl: HTMLElement) => grid.append(el('span', 'set-label', label), ctrl);
    const change = (patch: Partial<RoomSettings>) => c.send({ t: 'settings', settings: { ...st, ...patch } as unknown as Record<string, unknown> });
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
    row('Nuclear weapons', segmented([['20', 'After 20 min'], ['40', 'After 40 min'], ['0', 'Anytime'], ['-1', 'Off']], String(st.nukesAfter), (v) => change({ nukesAfter: Number(v) })));
    row('Time limit', segmented([['0', 'None'], ['30', '30 min'], ['45', '45 min'], ['60', '60 min'], ['90', '90 min']], String(st.timeLimit), (v) => change({ timeLimit: Number(v) })));
    if (!isHost) grid.querySelectorAll('select, button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
    const body = el('div', 'game-body');
    body.append(grid, this.preview.el);
    set.appendChild(body);
    p.appendChild(set);
    this.preview.show(st.mapType === RANDOM_MAP ? null : { seed: st.seed, size: st.mapSize, type: st.mapType, players: r.slots.length, teams: r.slots.map((s) => s.team) });

    // Ready and start
    const humans = r.slots.filter((s) => s.kind === 'human');
    const teams = new Set(r.slots.map((s) => s.team));
    const waiting = humans.filter((s, k) => !s.ready && r.slots.indexOf(s) !== r.host && k >= 0);
    const reason = humans.length < 2 ? 'Waiting for another player to join. Share the code.'
      : teams.size < 2 ? 'Put at least one player on another team.'
      : waiting.length ? `Waiting for ${waiting.map((s) => s.name).join(', ')} to be ready.` : '';
    const foot = el('div', 'lobby-foot');
    foot.append(el('span', this.error ? 'mp-error' : 'muted', this.error || reason));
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
