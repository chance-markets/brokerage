/**
 * Live prices for outcome tokens from Polymarket's market channel: the best bid and ask as the book moves, the last
 * trade, and each token's whole book (Polymarket's snapshot, kept current level by level). One socket for the tab,
 * subscriptions added and dropped as screens come and go.
 */

import type { Book } from "./data";

const WS = "wss://ws-subscriptions-clob.polymarket.com/ws/market";

export interface Quote { bid: number | null; ask: number | null; last: number | null; time?: number }
type Listener = (tokenId: string, q: Quote) => void;
/** One token's book by price: shares at each level. */
interface Levels { bids: Map<number, number>; asks: Map<number, number> }

class MarketSocket {
  private ws: WebSocket | null = null;
  private want = new Map<string, number>();
  private quotes = new Map<string, Quote>();
  private books = new Map<string, Levels>();
  private listeners = new Set<Listener>();
  private bookListeners = new Map<string, Set<() => void>>();
  private ping: ReturnType<typeof setInterval> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private linger: ReturnType<typeof setTimeout> | undefined;
  private tries = 0;

  quote(tokenId: string): Quote | undefined {
    return this.quotes.get(tokenId);
  }

  /** The token's live book, best price first on each side, or null until Polymarket has sent it. */
  book(tokenId: string): Book | null {
    const b = this.books.get(tokenId);
    if (!b) return null;
    return { bids: [...b.bids].sort((x, y) => y[0] - x[0]), asks: [...b.asks].sort((x, y) => x[0] - y[0]) };
  }

  /** Follow one token's book: `moved` runs on every change (often: read `book()` at your own pace). */
  followBook(tokenId: string, moved: () => void): () => void {
    const set = this.bookListeners.get(tokenId) ?? new Set();
    set.add(moved);
    this.bookListeners.set(tokenId, set);
    const off = this.follow([tokenId], () => {});
    return () => { set.delete(moved); if (!set.size) this.bookListeners.delete(tokenId); off(); };
  }

  /** Follow these tokens until the returned function is called. */
  follow(tokenIds: string[], listener: Listener): () => void {
    this.listeners.add(listener);
    clearTimeout(this.linger);
    const fresh = tokenIds.filter((t) => {
      const n = this.want.get(t) ?? 0;
      this.want.set(t, n + 1);
      return n === 0;
    });
    if (!this.ws) this.open();
    else if (fresh.length && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ operation: "subscribe", assets_ids: fresh }));
    return () => {
      this.listeners.delete(listener);
      const gone: string[] = [];
      for (const t of tokenIds) {
        const n = (this.want.get(t) ?? 1) - 1;
        if (n <= 0) { this.want.delete(t); this.quotes.delete(t); this.books.delete(t); gone.push(t); } else this.want.set(t, n);
      }
      if (gone.length && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ operation: "unsubscribe", assets_ids: gone }));
      // Moving between screens drops one set and follows the next: keep the socket a moment rather than reconnect.
      if (!this.want.size) { clearTimeout(this.linger); this.linger = setTimeout(() => { if (!this.want.size) this.close(); }, 8_000); }
    };
  }

  private open() {
    if (typeof WebSocket === "undefined" || this.ws) return;
    const s = new WebSocket(WS);
    this.ws = s;
    s.onopen = () => {
      this.tries = 0;
      s.send(JSON.stringify({ assets_ids: [...this.want.keys()], type: "market", initial_dump: true }));
      this.ping = setInterval(() => { if (s.readyState === WebSocket.OPEN) s.send("PING"); }, 10_000);
    };
    s.onmessage = (e) => {
      const text = typeof e.data === "string" ? e.data : "";
      if (!text.startsWith("{") && !text.startsWith("[")) return;
      let msgs: unknown;
      try { msgs = JSON.parse(text); } catch { return; }
      for (const m of Array.isArray(msgs) ? msgs : [msgs]) this.take(m as Record<string, unknown>);
    };
    s.onclose = () => {
      clearInterval(this.ping);
      if (this.ws === s) this.ws = null;
      if (this.want.size) this.retry = setTimeout(() => this.open(), Math.min(30_000, 1_000 * 2 ** this.tries++));
    };
    s.onerror = () => s.close();
  }

  private close() {
    clearInterval(this.ping);
    clearTimeout(this.retry);
    const s = this.ws;
    this.ws = null;
    s?.close();
  }

  private set(tokenId: string, patch: Partial<Quote>, timestamp: unknown) {
    if (!this.want.has(tokenId)) return;
    const ms = Number(timestamp);
    const time = (Number.isFinite(ms) && ms > 0 ? ms : Date.now()) / 1000;
    const next = { ...(this.quotes.get(tokenId) ?? { bid: null, ask: null, last: null }), ...patch, time };
    this.quotes.set(tokenId, next);
    for (const l of this.listeners) l(tokenId, next);
  }

  private moved(tokenId: string) {
    for (const l of this.bookListeners.get(tokenId) ?? []) l();
  }

  private take(m: Record<string, unknown>) {
    const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x > 0 && x < 1 ? x : null; };
    const shares = (v: unknown) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : null; };
    switch (m.event_type) {
      case "book": {
        // A whole book: Polymarket sends one on subscribing and again after trades.
        const asset = String(m.asset_id);
        const levels = (rows: unknown) => {
          const out = new Map<number, number>();
          for (const r of Array.isArray(rows) ? rows : []) {
            const p = n((r as { price?: unknown }).price), s = shares((r as { size?: unknown }).size);
            if (p != null && s) out.set(p, s);
          }
          return out;
        };
        const b = { bids: levels(m.bids), asks: levels(m.asks) };
        if (this.want.has(asset)) this.books.set(asset, b);
        const last = n(m.last_trade_price);
        this.set(asset, { bid: b.bids.size ? Math.max(...b.bids.keys()) : null, ask: b.asks.size ? Math.min(...b.asks.keys()) : null, ...(last != null ? { last } : {}) }, m.timestamp);
        this.moved(asset);
        break;
      }
      case "price_change":
        // One level at a time, for both of a market's tokens: the new size at that price (0 takes the level away).
        for (const c of Array.isArray(m.price_changes) ? m.price_changes : []) {
          const x = c as Record<string, unknown>;
          const asset = String(x.asset_id), b = this.books.get(asset);
          const p = n(x.price), s = shares(x.size);
          if (b && p != null && s != null) {
            const side = x.side === "BUY" ? b.bids : x.side === "SELL" ? b.asks : null;
            if (side) { if (s > 0) side.set(p, s); else side.delete(p); }
          }
          this.set(asset, { bid: n(x.best_bid), ask: n(x.best_ask) }, m.timestamp);
          if (b) this.moved(asset);
        }
        break;
      case "last_trade_price":
        this.set(String(m.asset_id), { last: n(m.price) }, m.timestamp);
        break;
    }
  }
}

let shared: MarketSocket | null = null;
export const marketSocket = () => (shared ??= new MarketSocket());

/**
 * The price Polymarket shows for an outcome: the middle of the book, or the last trade while the spread is over 10¢.
 * Never a price outside the live book: a last trade past the best bid or ask (or none yet) gives way to the book.
 */
export function shownPrice(q: Quote | undefined): number | null {
  if (!q) return null;
  const { bid, ask, last } = q;
  if (bid != null && ask != null && ask - bid <= 0.1 + 1e-9) return (bid + ask) / 2;
  if (last != null && (bid == null || last >= bid) && (ask == null || last <= ask)) return last;
  if (bid != null && ask != null) return (bid + ask) / 2;
  return bid ?? ask ?? null;
}
