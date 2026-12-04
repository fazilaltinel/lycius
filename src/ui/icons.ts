// House icon set: 24px grid, 1.75 stroke, square caps, one solid accent shape each.
// Kept in one file so every icon follows the same rules.

const wrap = (body: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  food: wrap(
    `<path d="M12 21V8"/><path d="M12 12c-3 0-4.5-1.8-4.5-4.5C10.2 7.5 12 9 12 12z" fill="currentColor"/><path d="M12 12c3 0 4.5-1.8 4.5-4.5C13.8 7.5 12 9 12 12z" fill="currentColor"/><path d="M12 17c-3 0-4.5-1.8-4.5-4.5C10.2 12.5 12 14 12 17zM12 17c3 0 4.5-1.8 4.5-4.5C13.8 12.5 12 14 12 17z"/><path d="M12 8V3"/>`,
  ),
  timber: wrap(
    `<rect x="3" y="9" width="14" height="8"/><circle cx="18" cy="13" r="3.5" fill="currentColor"/><path d="M6 9V6M10 17v2"/>`,
  ),
  metal: wrap(`<path d="M3 18l3-7h12l3 7z" fill="currentColor"/><path d="M7 11l2-5h6l2 5"/>`),
  wealth: wrap(`<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4" fill="currentColor"/>`),
  knowledge: wrap(`<path d="M3 5h7l2 2 2-2h7v14h-7l-2 1-2-1H3z"/><path d="M12 7v13"/><path d="M15 9h3M15 12h3" />`),
  oil: wrap(`<path d="M12 3l6 9a6 6 0 11-12 0z" fill="currentColor"/>`),
  move: wrap(`<path d="M5 19L19 5"/><path d="M9 5h10v10"/>`),
  stop: wrap(`<rect x="6" y="6" width="12" height="12" fill="currentColor"/>`),
  build: wrap(`<path d="M4 20l9-9"/><path d="M11 5l4-2 6 6-2 4z" fill="currentColor"/>`),
  attack: wrap(`<path d="M5 19L17 7"/><path d="M14 4h6v6" /><path d="M4 16l4 4"/>`),
  patrol: wrap(`<path d="M5 9h12l-3-3M19 15H7l3 3"/>`),
  garrison: wrap(`<path d="M4 20V9l8-5 8 5v11z"/><rect x="10" y="13" width="4" height="7" fill="currentColor"/>`),
  menu: wrap(`<path d="M4 7h16M4 12h16M4 17h16"/>`),
  pause: wrap(`<path d="M8 5v14M16 5v14"/>`),
  clock: wrap(`<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>`),
  pop: wrap(`<circle cx="12" cy="8" r="3.5" fill="currentColor"/><path d="M5 20c0-4 3-6 7-6s7 2 7 6"/>`),
  city: wrap(`<path d="M3 20V11l4-3 4 3v9M11 20V7l5-3 5 3v13"/><rect x="14" y="13" width="3" height="7" fill="currentColor"/>`),
  citizen: wrap(`<circle cx="12" cy="6.5" r="3" fill="currentColor"/><path d="M7 21v-6l2-4h6l2 4v6"/>`),
  scout: wrap(`<path d="M4 17l3-6h8l3-3 2 1-2 4v4"/><path d="M7 17v3M16 17v3"/><circle cx="11" cy="6" r="2.5" fill="currentColor"/>`),
  farm: wrap(`<path d="M3 20h18"/><path d="M5 20v-6M9 20v-6M13 20v-6"/><path d="M15 20v-7l3-3 3 3v7z" fill="currentColor"/>`),
  woodcamp: wrap(`<path d="M3 20h18"/><path d="M4 20v-7l5-4 5 4v7z" fill="currentColor"/><path d="M16 17h5M16 14h5"/>`),
  mine: wrap(`<path d="M2 20l6-10 4 4 3-5 7 11z"/><path d="M10 20v-4h4v4" fill="currentColor"/>`),
  back: wrap(`<path d="M10 6l-6 6 6 6"/><path d="M4 12h16"/>`),
  rally: wrap(`<path d="M6 21V3"/><path d="M6 4h12l-3 4 3 4H6z" fill="currentColor"/>`),
  hammer: wrap(`<path d="M4 20l9-9"/><path d="M11 5l4-2 6 6-2 4z" fill="currentColor"/>`),
  spearman: wrap(`<path d="M17 3v18"/><path d="M15 6l2-4 2 4z" fill="currentColor"/><circle cx="9" cy="5.5" r="2.5" fill="currentColor"/><path d="M5 21v-6l2-5h4l2 5v6"/>`),
  bowman: wrap(`<path d="M15 3c5 4 5 14 0 18"/><path d="M15 3v18" stroke-width="1"/><path d="M6 12h12"/><circle cx="7" cy="5.5" r="2.5" fill="currentColor"/>`),
  rider: wrap(`<path d="M3 17l3-6h9l3-3 3 1-2 4v4"/><path d="M6 17v3M15 17v3"/><path d="M10 9l8-7"/><circle cx="10" cy="5" r="2.2" fill="currentColor"/>`),
  catapult: wrap(`<path d="M3 17h14"/><circle cx="6" cy="19" r="2"/><circle cx="14" cy="19" r="2"/><path d="M8 17l9-12"/><circle cx="18.5" cy="4" r="2" fill="currentColor"/>`),
  barracks: wrap(`<path d="M2 20h20"/><path d="M3 20v-8h18v8"/><path d="M2 12l10-6 10 6z" fill="currentColor"/><path d="M10 20v-4h4v4"/>`),
  stable: wrap(`<path d="M2 20h20"/><path d="M4 20V11l6-4 6 4v9"/><path d="M8 20v-5h4v5"/><path d="M16 15h6M16 18h6"/>`),
  siege: wrap(`<path d="M2 20h20"/><path d="M4 20V10h10v10"/><path d="M14 12l7-8"/><path d="M3 10l6-4 6 4z" fill="currentColor"/>`),
  sword: wrap(`<path d="M5 19L18 6V3h3v3L8 19"/><path d="M4 16l4 4"/><path d="M3 21l2-2"/>`),
  age: wrap(`<path d="M4 20h16"/><path d="M6 20V9M10 20V9M14 20V9M18 20V9"/><path d="M3 9l9-6 9 6z" fill="currentColor"/>`),
  tank: wrap(`<path d="M3 15h18l-2 4H5z" fill="currentColor"/><path d="M6 15v-4h9v4"/><path d="M15 12h7"/>`),
  factory: wrap(`<path d="M2 21h20"/><path d="M3 21V11l5 3V11l5 3V11l5 3v7"/><path d="M18 14V4h3v17" fill="currentColor"/>`),
  ship: wrap(`<path d="M3 16h18l-3 4H6z" fill="currentColor"/><path d="M11 4v12M11 5l7 8h-7"/>`),
  transport: wrap(`<path d="M3 15h18l-3 5H6z" fill="currentColor"/><rect x="7" y="9" width="4" height="4"/><rect x="13" y="9" width="4" height="4"/>`),
  dock: wrap(`<path d="M2 19c3 0 3-1.5 5-1.5S10 19 12 19s3-1.5 5-1.5 3 1.5 5 1.5"/><path d="M4 15V9l5-4 5 4v6"/><path d="M14 13h7"/>`),
  unload: wrap(`<path d="M3 13h18l-3 5H6z" fill="currentColor"/><path d="M12 3v7M9 7l3 3 3-3"/>`),
  plane: wrap(`<path d="M12 2v20M4 11l8 2 8-2M8 20l4-2 4 2"/>`),
  bomber: wrap(`<path d="M12 3v16M2 11l10 2 10-2M8 20l4-2 4 2"/><circle cx="7" cy="12" r="1.5" fill="currentColor"/><circle cx="17" cy="12" r="1.5" fill="currentColor"/>`),
  heli: wrap(`<path d="M3 5h18M12 5v4"/><path d="M6 13a6 4 0 0012 0 6 4 0 00-12 0z" fill="currentColor"/><path d="M18 13h4M8 19h8"/>`),
  flak: wrap(`<path d="M4 20h16"/><path d="M8 20v-4h8v4"/><path d="M10 16l6-11M13 16l6-9"/>`),
  airbase: wrap(`<path d="M2 21h20"/><path d="M3 21v-6a6 6 0 0112 0v6"/><path d="M18 21V9h3v12"/>`),
  trophy: wrap(`<path d="M7 4h10v5a5 5 0 01-10 0z" fill="currentColor"/><path d="M7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4M12 14v4M8 21h8"/>`),
  wonder: wrap(`<path d="M2 21h20"/><path d="M12 3l8 18H4z" fill="currentColor"/>`),
  silo: wrap(`<path d="M3 21h18"/><path d="M9 21V9l3-6 3 6v12" fill="currentColor"/><path d="M7 21v-4M17 21v-4"/>`),
  nuke: wrap(`<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 10L9 4a8 8 0 016 0zM13.7 13l6.3-.5a8 8 0 01-3 5.2zM10.3 13L4 12.5a8 8 0 003 5.2z" fill="currentColor"/>`),
  alert: wrap(`<path d="M12 3l10 18H2z"/><path d="M12 10v5" /><rect x="11" y="17" width="2" height="2" fill="currentColor" stroke="none"/>`),
} as const;

export type IconName = keyof typeof ICONS;
