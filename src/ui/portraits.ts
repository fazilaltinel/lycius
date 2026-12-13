import { ENTITY_DEFS, EntityKind } from '../data/entities';
import { colorOf } from '../data/players';
import { ICONS, IconName } from './icons';

// Small two-tone reliefs. The dark face of each roof and the banner pick up the owner's colour.
function skyline(age: number, kind: number): string {
  const roof = age < 2 ? 'M30 40 60 23 90 40Z' : age < 4 ? 'M31 40 44 20H76L89 40Z'
    : age === 4 ? 'M36 40A24 24 0 0 1 84 40Z' : 'M32 40V31H45V24H75V31H88V40Z';
  const columns = kind === EntityKind.Library || age < 2;
  return `<path stroke="var(--text)" d="M60 26V6"/><path fill="currentColor" d="M61 6l21 5-21 5z"/>
    <path fill="var(--text-2)" d="M16 65V45L30 34 44 45V65M76 65V45L90 34 104 45V65"/>
    <path fill="var(--panel)" d="M12 46 30 32 48 46M72 46 90 32 108 46M23 51h5v9h-5M92 51h5v9h-5"/>
    <path fill="var(--text)" d="M35 40h50v24H35zM30 64h60v3H30zM25 68h70v2H25z"/>
    <path fill="currentColor" stroke="var(--text)" stroke-width="2" d="${roof}"/>
    <path fill="var(--panel)" d="M54 64V53a6 6 0 0 1 12 0v11M32 42h56v2H32z"/>
    <path fill="var(--panel)" d="${columns ? 'M39 44h4v19h-4M47 44h4v19h-4M69 44h4v19h-4M77 44h4v19h-4' : 'M41 49h6v8h-6M73 49h6v8h-6'}"/>
    <circle fill="var(--text)" cx="60" cy="34" r="3"/>`;
}

function bust(civilian: boolean, age: number): string {
  const headwear = civilian
    ? 'M39 38Q31 6 62 9L76 14 81 24 66 21 57 28 54 39 47 32 44 44Z'
    : age < 3 ? 'M34 35Q34 5 60 7T84 29L62 28 58 53 49 48 48 31Z'
    : age < 5 ? 'M31 32 42 26 40 8 70 11 77 23 88 25 77 31Z'
    : 'M33 35 37 29Q39 6 59 7T81 23L89 27Z';
  return `<path fill="var(--text)" d="M45 23 72 17 76 32 82 41 76 42 74 53 61 54 62 62 43 56 47 44Z"/>
    <path fill="var(--accent)" d="M40 23 67 19 57 32 61 38 55 44 74 53 61 54 62 61 43 56 47 44Z"/>
    <path fill="var(--panel)" d="M66 33 75 32 71 36ZM69 45h7l-2 2Z"/>
    <path fill="var(--obsidian)" stroke="var(--bronze)" d="${headwear}"/>
    <path fill="currentColor" stroke="var(--text)" d="M15 76 22 64 42 53 43 48 65 58 67 62 84 68 90 76Z"/>
    <path fill="var(--panel)" d="M32 76 42 58 65 71 43 64 40 76M55 57 68 62 73 76Z"/>`;
}

/** A selection portrait with a constant silhouette at HUD scale and the exact command insignia. */
export function portrait(kind: number, owner: number, age: number, icon: IconName, group: boolean): string {
  const def = ENTITY_DEFS[kind];
  const person = def.builder || def.line === 'heavy' || def.line === 'ranged';
  const art = group ? '' : def.building ? skyline(age, kind) : person ? bust(!!def.builder, age) : '';
  return `<svg class="relief" viewBox="0 0 120 76" aria-hidden="true" style="color:${colorOf(owner).tint}">
    <rect width="120" height="76" fill="var(--raised)"/>
    <circle cx="60" cy="44" r="36" fill="currentColor" opacity=".22"/>
    <path fill="var(--line-strong)" d="M0 46 19 24 33 40 46 30 80 50 98 32 108 39 120 25V76H0Z"/>
    <path fill="var(--void)" d="M0 49 19 43 55 61 96 55 120 42V76H0Z"/>
    ${art || '<path fill="currentColor" stroke="var(--bronze)" d="M34 6h52v49L60 70 34 55Z"/>'}
    </svg><span class="${art ? 'insignia' : 'emblem'}">${ICONS[group ? 'pop' : icon]}</span>`;
}
