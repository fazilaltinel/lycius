/**
 * Context cursors as inline SVG data URLs (dark outline so they read on any
 * terrain). Hotspots point at the tip of the tool.
 */
const svg = (body: string) =>
  `url("data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32' viewBox='0 0 32 32'>${body}</svg>`)}")`;

const outline = (d: string, fill: string) =>
  `<path d='${d}' fill='none' stroke='#0d1110' stroke-width='5' stroke-linejoin='round' stroke-linecap='round'/>` +
  `<path d='${d}' fill='none' stroke='${fill}' stroke-width='2.4' stroke-linejoin='round' stroke-linecap='round'/>`;

/** Sword, tip at the top-left. */
const SWORD = svg(
  outline('M3 3 L20 20 M15 23 L23 15 M20 20 L27 27', '#c9564a') +
  `<path d='M3 3 L9 4 L4 9 Z' fill='#c9564a' stroke='#0d1110' stroke-width='1'/>`,
);

/** Hammer for build / repair / gather. */
const HAMMER = svg(
  outline('M4 4 L18 18', '#c8a36a') + outline('M14 8 L20 2 L28 10 L22 16 Z', '#c8a36a'),
);

/** Anchor-ish arrow down into a boat, for boarding. */
const BOARD = svg(
  outline('M16 3 L16 18 M10 12 L16 18 L22 12', '#4fa8a2') + outline('M5 22 L27 22 L23 28 L9 28 Z', '#4fa8a2'),
);

export const CURSORS = {
  attack: `${SWORD} 3 3, crosshair`,
  work: `${HAMMER} 4 4, pointer`,
  board: `${BOARD} 16 3, pointer`,
  target: 'crosshair',
  none: '',
} as const;

export type CursorKind = keyof typeof CURSORS;
