import { nationOf, NationId } from '../data/nations';

/**
 * National flags: a hanging banner in the nation's colour with a pale inner
 * border and its emblem. Drawn on a 90 × 120 grid.
 */
const INK = '#E4D3B2';
const DARK_INK = '#F1E2BC';

const EMBLEMS: Record<NationId, string> = {
  // Mountain: two peaks with a snow line, over a plinth.
  tauria: `
    <path d="M18 72 L38 38 L45 48 L54 33 L72 72 Z" fill="${INK}"/>
    <path d="M38 38 L33 47 L39 45 L42 50 Z M54 33 L49 42 L55 40 L58 44 Z" fill="#fff8e6" opacity=".85"/>
    <rect x="20" y="76" width="50" height="4" fill="${INK}"/>`,
  // Anchor inside a ring: order and the centre.
  ankyria: `
    <circle cx="45" cy="52" r="24" fill="none" stroke="${INK}" stroke-width="5"/>
    <rect x="42" y="30" width="6" height="40" fill="${INK}"/>
    <rect x="31" y="36" width="28" height="5" fill="${INK}"/>
    <path d="M28 55 Q45 76 62 55" fill="none" stroke="${INK}" stroke-width="5"/>
    <rect x="33" y="72" width="24" height="5" fill="${INK}"/>`,
  // Eagle: spread wings and a head, seen from the front.
  kutaria: `
    <path d="M45 30 L49 38 L41 38 Z" fill="${DARK_INK}"/>
    <path d="M14 38 L38 48 L45 40 L52 48 L76 38 L66 58 L52 58 L45 80 L38 58 L24 58 Z" fill="${INK}"/>
    <path d="M45 50 L41 57 L45 66 L49 57 Z" fill="#762E35" opacity=".55"/>`,
  // Golden sun: a ring, a diamond and eight rays.
  lydora: `
    <circle cx="45" cy="54" r="19" fill="none" stroke="#F6E2A8" stroke-width="4"/>
    <path d="M45 40 L54 54 L45 68 L36 54 Z" fill="#F6E2A8"/>
    ${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<rect x="43" y="24" width="4" height="8" fill="#F6E2A8" transform="rotate(${a} 45 54)"/>`).join('')}`,
  // Fortress: a crenellated keep with a gate.
  hattora: `
    <path d="M24 32 h8 v6 h6 v-6 h14 v6 h6 v-6 h8 v44 h-15 v-14 a6 6 0 0 0 -12 0 v14 h-15 Z" fill="${INK}"/>
    <rect x="20" y="78" width="50" height="4" fill="${INK}"/>`,
  // Gordian knot: two interlaced diamonds crossed.
  gordia: `
    <g fill="none" stroke="${INK}" stroke-width="5" stroke-linejoin="round">
      <path d="M45 28 L69 52 L45 76 L21 52 Z"/>
      <path d="M45 38 L59 52 L45 66 L31 52 Z"/>
      <path d="M34 41 L56 63 M56 41 L34 63"/>
    </g>`,
};

/** A nation's flag as inline SVG. */
export function flagSvg(id: string): string {
  const n = nationOf(id);
  return `<svg class="flag" viewBox="0 0 90 120" role="img" aria-label="${n.name} flag">
    <path d="M2 2 H88 V92 L45 118 L2 92 Z" fill="${n.color}"/>
    <path d="M9 9 H81 V88 L45 110 L9 88 Z" fill="none" stroke="${INK}" stroke-opacity=".75" stroke-width="2"/>
    ${EMBLEMS[n.id]}
  </svg>`;
}
