/** Small form controls shared by the menus and lobbies. */

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};

export function select(options: (string[] | [string, string])[], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = el('select', 'input') as HTMLSelectElement;
  for (const [v, label] of options) {
    const o = el('option') as HTMLOptionElement;
    o.value = v;
    o.textContent = label;
    if (v === value) o.selected = true;
    s.appendChild(o);
  }
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

export function segmented(options: [string, string][], value: string, onChange: (v: string) => void): HTMLElement {
  const g = el('div', 'seg');
  for (const [v, label] of options) {
    const b = el('button', 'seg-btn' + (v === value ? ' on' : ''), label);
    b.setAttribute('aria-pressed', String(v === value));
    b.addEventListener('click', () => {
      g.querySelectorAll('.seg-btn').forEach((x) => {
        x.classList.toggle('on', x === b);
        x.setAttribute('aria-pressed', String(x === b));
      });
      onChange(v);
    });
    g.appendChild(b);
  }
  return g;
}
