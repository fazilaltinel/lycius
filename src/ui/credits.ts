import { LICENSE_NAME, SOURCE_URL } from '../data/project';

/** Credits for third-party art (CC BY requires visible attribution), and where the source code is. */
const el = (tag: string, cls: string, html = '') => {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  return e;
};

const LINES: [string, string][] = [
  ['Menu music', '<a href="https://www.scottbuckley.com.au/library/song-of-the-forge/" target="_blank" rel="noopener">\'Song Of The Forge\'</a> by Scott Buckley, released under <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC-BY 4.0</a>. www.scottbuckley.com.au'],
  ['Low Poly Military Vehicles', 'by <a href="https://poly.pizza/bundle/Low-Poly-Military-Vehicles-lSgBuYh48X" target="_blank" rel="noopener">Zsky</a>, <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>. Helicopters and armoured car, recoloured.'],
  ['Aircraft, ships, artillery', 'CC BY 3.0 models from Poly Pizza: "plane 2" by Jake Blakeley, "Aeroplane" by Gilang Romadhan, "Jet" by jeremy, "Low poly Fighter" by Stephen Graybill, "low poly battleship" by angelo raffaele Catalano, "Simple Battleship" by Thomas de Rivaz, "artileria" by Andreev Evgeny, "CANON.LONG.FAR.AWAY" by Семён Хазам, "Drakkar" by Aimé Tribolet, "M939 Truck" by J-Toastie, two "Jet" models by Poly by Google, turrets by Zsky. Recoloured and rescaled.'],
  ['Quaternius', '<a href="https://quaternius.com" target="_blank" rel="noopener">quaternius.com</a>, CC0. Buildings, trees, animals, characters, animations, tanks.'],
  ['Kenney', '<a href="https://kenney.nl" target="_blank" rel="noopener">kenney.nl</a>, CC0. Modern city blocks, ships, siege engines, props.'],
  ['Fonts', 'Inter, Barlow Condensed and Cinzel, SIL Open Font License.'],
  ['Source code', `Lycius is free software under the ${LICENSE_NAME}. Get the source, report bugs or contribute at <a href="${SOURCE_URL}" target="_blank" rel="noopener">${SOURCE_URL.replace('https://', '')}</a>.`],
  ['Privacy', `No accounts, no ads, no cookies. Settings and saved games stay in your browser. Online, other players in your game see the name you choose; the server keeps only counts of games played, never names or addresses. <a href="${SOURCE_URL}/blob/main/PRIVACY.md" target="_blank" rel="noopener">Read the privacy note</a>.`],
];

export function openCredits(parent: HTMLElement) {
  const root = el('div', 'overlay show');
  const card = el('div', 'dialog settings-dialog');
  card.appendChild(el('h2', 'dialog-title', 'Credits and privacy'));
  card.appendChild(el('p', 'credits-intro', 'Lycius is made with this freely licensed music and art. Thank you to their authors.'));
  for (const [name, text] of LINES) {
    const row = el('div', 'set-row credits-row');
    row.append(el('span', 'set-name', name), el('span', 'credits-text', text));
    card.appendChild(row);
  }
  const actions = el('div', 'dialog-actions');
  const done = el('button', 'btn primary', '<span>Done</span>');
  const close = () => root.remove();
  done.addEventListener('click', close);
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  actions.append(done);
  card.appendChild(actions);
  root.appendChild(card);
  parent.appendChild(root);
}
