import { ClientMessage, PROTOCOL_VERSION, ServerMessage } from './protocol';

/**
 * The connection to a multiplayer server. `connect` resolves once the server
 * has accepted the game's protocol version, or rejects with a message a player
 * can read.
 */
export class NetClient {
  private handlers = new Set<(m: ServerMessage) => void>();
  private closers = new Set<(why: string) => void>();
  private closedByUs = false;

  private constructor(private ws: WebSocket) {
    ws.addEventListener('message', (e) => {
      let m: ServerMessage;
      try { m = JSON.parse(String(e.data)); } catch { return; }
      for (const h of [...this.handlers]) h(m);
    });
    ws.addEventListener('close', () => {
      if (this.closedByUs) return;
      for (const c of [...this.closers]) c('The connection to the server was lost.');
    });
  }

  static connect(url: string, timeoutMs = 8000): Promise<NetClient> {
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try { ws = new WebSocket(url); } catch { reject(new Error(`"${url}" is not a valid server address.`)); return; }
      const client = new NetClient(ws);
      let settled = false;
      const fail = (why: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.close();
        reject(new Error(why));
      };
      const timer = setTimeout(() => fail('The server did not answer.'), timeoutMs);
      ws.addEventListener('open', () => client.send({ t: 'hello', protocol: PROTOCOL_VERSION, game: 'lycius' }));
      ws.addEventListener('error', () => fail('Could not reach the server.'));
      const off = client.on((m) => {
        if (m.t === 'welcome') {
          settled = true;
          clearTimeout(timer);
          off();
          resolve(client);
        } else if (m.t === 'error') {
          fail(m.message);
        }
      });
    });
  }

  send(m: ClientMessage) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Listen to every message; returns a function that stops listening. */
  on(h: (m: ServerMessage) => void): () => void {
    this.handlers.add(h);
    return () => this.handlers.delete(h);
  }

  /** Called if the connection drops (not when we close it ourselves). */
  onClose(h: (why: string) => void): () => void {
    this.closers.add(h);
    return () => this.closers.delete(h);
  }

  close() {
    this.closedByUs = true;
    this.handlers.clear();
    this.closers.clear();
    if (this.ws.readyState === WebSocket.OPEN) this.send({ t: 'leave' });
    this.ws.close();
  }
}
