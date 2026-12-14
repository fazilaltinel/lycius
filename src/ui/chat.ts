import { el } from './controls';

/** Bounded room chat. Names and messages are always text and stay out of replays. */
export class Chat {
  readonly root = el('div', 'room-chat');
  private lines = el('div', 'chat-lines');
  private input = el('input', 'input');

  constructor(send: (text: string) => void) {
    this.lines.setAttribute('role', 'log');
    this.lines.setAttribute('aria-label', 'Room chat');
    this.input.placeholder = 'Message everyone';
    this.input.maxLength = 200;
    this.input.setAttribute('aria-label', 'Message everyone');
    const form = el('form');
    form.onsubmit = e => {
      e.preventDefault();
      const text = this.input.value.trim();
      if (text) send(text);
      this.input.value = '';
    };
    form.append(this.input, el('button', 'btn small', 'Send'));
    this.root.append(this.lines, form);
  }

  add(name: string, message: string) {
    const line = el('div');
    const author = el('strong');
    author.textContent = name;
    line.append(author, '  ', message);
    this.lines.append(line);
    while (this.lines.childElementCount > 40) this.lines.firstElementChild!.remove();
    this.lines.scrollTop = this.lines.scrollHeight;
  }

  /** Compact, keyboard-accessible in-game view. */
  mount(parent: HTMLElement) {
    const wrap = el('div', 'match-chat');
    const toggle = el('button', 'btn small', 'Chat');
    const open = (show: boolean) => {
      this.root.hidden = !show;
      toggle.textContent = show ? 'Close chat' : 'Chat';
      if (show) {
        this.lines.scrollTop = this.lines.scrollHeight;
        this.input.focus();
      } else this.input.blur();
    };
    toggle.onclick = () => open(!!this.root.hidden);
    this.input.onkeydown = e => {
      if (e.key === 'Escape') { e.preventDefault(); open(false); }
    };
    window.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.repeat || !this.root.hidden || document.querySelector('.overlay.show')) return;
      if (e.target instanceof HTMLElement && e.target.matches('button, input, textarea, select')) return;
      e.preventDefault();
      open(true);
    });
    wrap.append(toggle, this.root);
    parent.append(wrap);
    open(false);
  }
}
