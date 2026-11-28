/** Client WebSocket du mode en ligne. Les messages sont traités dans l'ordre, un par un. */
import type { ClientMsg, ServerMsg } from './protocol';

export class NetClient {
  private ws: WebSocket | null = null;
  private queue: ServerMsg[] = [];
  private busy = false;
  onMessage: (m: ServerMsg) => Promise<void> | void = () => {};
  onClose: () => void = () => {};

  static defaultUrl() {
    const env = import.meta.env.VITE_SERVER_URL as string | undefined;
    if (env) return env;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const port = import.meta.env.DEV ? '8787' : location.port;
    return `${proto}//${location.hostname}${port ? ':' + port : ''}/ws`;
  }

  connect(url = NetClient.defaultUrl()): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error('Serveur injoignable')), 6000);
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        reject(new Error('Serveur injoignable'));
      };
      ws.onclose = () => this.onClose();
      ws.onmessage = (ev) => {
        try {
          this.queue.push(JSON.parse(ev.data as string) as ServerMsg);
          void this.pump();
        } catch {
          /* message invalide */
        }
      };
    });
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const m = this.queue.shift()!;
      try {
        await this.onMessage(m);
      } catch (e) {
        console.error(e);
      }
    }
    this.busy = false;
  }

  send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close() {
    this.ws?.close();
    this.ws = null;
  }
}
