/**
 * Derive's socket, from the browser: JSON-RPC calls (every method works over it, and it's the one door Derive opens
 * to other sites) and subscriptions. It reconnects by itself, logs in again and resubscribes; a call made while it's
 * down waits for it. Answers that don't come in time reject; nothing is ever sent twice.
 */
import { DERIVE } from "./constants";

export class DvError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
    this.name = "DvError";
  }
}

type Login = { wallet: string; timestamp: string; signature: string };
type Listener = (data: unknown) => void;

export class DeriveSocket {
  private ws: WebSocket | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private waiting: string[] = [];
  private channels = new Map<string, Set<Listener>>();
  private login: Login | null = null;
  private loggedIn: Promise<void> | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private closed = false;
  status: "connecting" | "open" | "closed" = "connecting";
  onStatus: ((s: DeriveSocket["status"]) => void) | null = null;

  constructor(private readonly url = DERIVE.wsUrl) {
    this.connect();
  }

  private setStatus(s: DeriveSocket["status"]) {
    this.status = s;
    this.onStatus?.(s);
  }

  private connect() {
    if (this.closed) return;
    this.setStatus("connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.setStatus("open");
      this.ping = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send("ping"); }, 30_000);
      // Log in first: private channels only open on a logged-in socket.
      const resume = async () => {
        if (this.login) await this.doLogin(this.login).catch(() => undefined);
        const names = [...this.channels.keys()];
        if (names.length) this.rpc("subscribe", { channels: names }).catch(() => undefined);
        const queued = this.waiting.splice(0);
        for (const q of queued) ws.send(q);
      };
      void resume();
    };
    ws.onmessage = (e) => {
      if (e.data === "pong") return;
      let m: { id?: number; result?: unknown; error?: { code: number; message: string; data?: unknown }; method?: string; params?: { channel?: string; data?: unknown } };
      try { m = JSON.parse(String(e.data)); } catch { return; }
      if (typeof m.id === "number" && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!;
        this.pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(new DvError(m.error.code, m.error.message, m.error.data));
        else p.resolve(m.result);
        return;
      }
      if (m.method === "subscription" && m.params?.channel) {
        for (const fn of this.channels.get(m.params.channel) ?? []) {
          try { fn(m.params.data); } catch { /* one listener can't stop the rest */ }
        }
      }
    };
    ws.onclose = () => {
      clearInterval(this.ping);
      this.loggedIn = null;
      if (this.closed) { this.setStatus("closed"); return; }
      this.setStatus("connecting");
      this.timer = setTimeout(() => this.connect(), Math.min(15_000, 500 * 2 ** Math.min(this.retry++, 5)));
    };
    ws.onerror = () => { try { ws.close(); } catch {} };
  }

  private send(frame: string) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(frame);
    else this.waiting.push(frame);
  }

  private rpc<T>(method: string, params: object, timeoutMs = 20_000): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new DvError(-1, "Derive didn't answer in time."));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.send(JSON.stringify({ id, method, params }));
    });
  }

  private doLogin(l: Login): Promise<void> {
    this.loggedIn = this.rpc("public/login", l).then(() => undefined);
    return this.loggedIn;
  }

  /** A call. Private methods wait for the login, if one was given. */
  call<T>(method: string, params: object = {}, timeoutMs?: number): Promise<T> {
    if (method.startsWith("private/") && this.loggedIn) return this.loggedIn.then(() => this.rpc<T>(method, params, timeoutMs));
    return this.rpc<T>(method, params, timeoutMs);
  }

  /** Log in with a trading key's signature; kept, and used again after every reconnect. */
  setLogin(l: Login): Promise<void> {
    this.login = l;
    return this.doLogin(l);
  }

  get hasLogin() { return this.login !== null; }

  /** Listen on a channel; the returned function stops listening (and unsubscribes when nobody else is). */
  subscribe(channel: string, fn: Listener): () => void {
    let set = this.channels.get(channel);
    if (!set) {
      set = new Set();
      this.channels.set(channel, set);
      const go = () => this.rpc("subscribe", { channels: [channel] }).catch(() => undefined);
      if (channel.match(/^\d+\./) && this.loggedIn) void this.loggedIn.then(go, () => undefined);
      else void go();
    }
    set.add(fn);
    return () => {
      const s = this.channels.get(channel);
      if (!s) return;
      s.delete(fn);
      if (!s.size) {
        this.channels.delete(channel);
        this.rpc("unsubscribe", { channels: [channel] }).catch(() => undefined);
      }
    };
  }

  close() {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new DvError(-1, "Closed.")); }
    this.pending.clear();
    try { this.ws?.close(); } catch {}
  }
}
