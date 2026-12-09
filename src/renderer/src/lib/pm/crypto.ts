/**
 * Polymarket's fast crypto markets: will a coin end its window (5 minutes, 15 minutes, 4 hours) at or above the price
 * it started at? One market per window, back to back, each with its own slug, so a screen follows the windows as
 * they roll over. Prices come from Polymarket's live feed of the Chainlink prices that settle them.
 */

export const COINS = ["BTC", "ETH", "SOL", "XRP", "DOGE", "HYPE", "BNB"] as const;
export type Coin = (typeof COINS)[number];
export const COIN_NAMES: Record<Coin, string> = { BTC: "Bitcoin", ETH: "Ethereum", SOL: "Solana", XRP: "XRP", DOGE: "Dogecoin", HYPE: "Hyperliquid", BNB: "BNB" };

export const INTERVALS = ["5m", "15m", "4h"] as const;
export type Interval = (typeof INTERVALS)[number];
export const INTERVAL_SECS: Record<Interval, number> = { "5m": 300, "15m": 900, "4h": 14_400 };
export const INTERVAL_NAMES: Record<Interval, string> = { "5m": "5 minutes", "15m": "15 minutes", "4h": "4 hours" };

export const isCoin = (v: string): v is Coin => (COINS as readonly string[]).includes(v);
export const isInterval = (v: string): v is Interval => (INTERVALS as readonly string[]).includes(v);

/** The window that holds `atSec`: its start (unix seconds). Windows line up on their own length. */
export const windowStart = (interval: Interval, atSec = Date.now() / 1000) => Math.floor(atSec / INTERVAL_SECS[interval]) * INTERVAL_SECS[interval];

export const windowSlug = (coin: Coin, interval: Interval, start: number) => `${coin.toLowerCase()}-updown-${interval}-${start}`;

/** A crypto window's slug, read back ("btc-updown-5m-1792103400"), or null for any other event. */
export function parseWindowSlug(slug: string): { coin: Coin; interval: Interval; start: number } | null {
  const m = /^([a-z]+)-updown-(5m|15m|4h)-(\d{9,11})$/.exec(slug);
  if (!m) return null;
  const coin = m[1].toUpperCase(), interval = m[2], start = Number(m[3]);
  if (!isCoin(coin) || !isInterval(interval) || start % INTERVAL_SECS[interval] !== 0) return null;
  return { coin, interval, start };
}

/** "2:41", "14:05", "3:12:40": what's left of a window. */
export function countdown(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(r)}` : `${m}:${two(r)}`;
}

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
/** "18:30–18:35" in this device's time. */
export const windowLabel = (start: number, interval: Interval) => `${clock.format(new Date(start * 1000))}–${clock.format(new Date((start + INTERVAL_SECS[interval]) * 1000))}`;

/* ── The live price feed ─────────────────────────────────────── */

export interface Tick { time: number; value: number }
type Token = () => Promise<string | null>;

/**
 * The server's live price stream (the 60-second Chainlink TWAP the windows settle on, which the server takes from
 * Polymarket's real-time feed): server-sent events over a signed-in fetch. Reconnects with backoff; returns a stop.
 */
function stream(path: string, token: Token, on: (event: string, data: unknown) => void, state?: (open: boolean) => void): () => void {
  let stopped = false;
  let ctl: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  const run = async () => {
    if (stopped) return;
    ctl = new AbortController();
    try {
      const t = await token();
      if (!t) throw new Error("signed out");
      const res = await fetch(path, { headers: { authorization: `Bearer ${t}` }, cache: "no-store", signal: ctl.signal });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      tries = 0;
      state?.(true);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let event = "message", data = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            else if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (!data) continue;
          try { on(event, JSON.parse(data)); } catch { /* not ours */ }
        }
      }
    } catch { /* tried again below */ }
    state?.(false);
    if (!stopped) retry = setTimeout(run, Math.min(30_000, 1_000 * 2 ** tries++));
  };
  void run();
  return () => {
    stopped = true;
    clearTimeout(retry);
    ctl?.abort();
  };
}

const isTick = (d: unknown): d is Tick => !!d && Number.isFinite((d as Tick).time) && Number.isFinite((d as Tick).value);

/**
 * One coin's live price: everything the server holds (up to 20 minutes, sent again whenever it gets a fresh snapshot),
 * then one price a second. Returns a stop.
 */
export function followPrice(coin: Coin, token: Token, on: { snapshot: (t: Tick[]) => void; tick: (t: Tick) => void; state?: (open: boolean) => void }): () => void {
  return stream(`/api/pm/prices?coin=${coin}`, token, (event, data) => {
    if (event === "snapshot" && Array.isArray(data)) on.snapshot(data.filter(isTick));
    else if (event === "tick" && isTick(data)) on.tick(data);
  }, on.state);
}

/** Every coin's live price (the latest of each, then each new one), for the Predictions home. Returns a stop. */
export function followAll(token: Token, on: (coin: Coin, t: Tick) => void): () => void {
  return stream("/api/pm/prices?coin=all", token, (event, data) => {
    const coin = String((data as { coin?: unknown })?.coin ?? "");
    if (event === "tick" && isTick(data) && isCoin(coin)) on(coin, { time: data.time, value: data.value });
  });
}
