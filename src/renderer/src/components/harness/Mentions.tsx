"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { IconCoins } from "@/components/kit/bunker-icons";
import { IconDesk } from "@/components/kit/house-icons";
import { DeriveGlyph, HyperliquidGlyph, PolymarketGlyph } from "@/components/kit/Marks";
import { useBunker } from "@/components/providers/BunkerProvider";
import { CoinMark, coinWithMark } from "@/components/trade/CoinMark";
import { lookSrc, type AgentView, type ConnectorsAnswer, type ConnectorView, type TeamView } from "@/lib/harness";
import { hasMark, makerOf } from "./ConnectorBits";

/** Brokerage's own apps, for @: each with the mark the sidebar gives it. */
const APP_TAGS = [
  { id: "perps", label: "Perps", sub: "Hyperliquid" },
  { id: "predictions", label: "Predictions", sub: "Polymarket" },
  { id: "options", label: "Options", sub: "Derive" },
  { id: "spot", label: "Spot", sub: "Tokens on Solana, Base and more" },
] as const;
type AppTag = (typeof APP_TAGS)[number]["id"];

function AppGlyph({ app, size }: { app: AppTag; size: number }) {
  if (app === "perps") return <HyperliquidGlyph size={size} />;
  if (app === "predictions") return <PolymarketGlyph size={size} />;
  if (app === "options") return <DeriveGlyph size={size} />;
  return <IconCoins size={size} />;
}

/** A connector's mark, when Brokerage has the service's own (the rest show their first letter). */
const connectorLogo = (c: { host?: string; from?: string | null }) => {
  const maker = makerOf(c);
  return maker && hasMark(maker) ? `/marks/${maker}.webp` : null;
};

/** A market for @, as /api/harness/suggest answers. */
interface Market { kind: "perp" | "stock" | "token" | "prediction"; label: string; sub: string; insert: string; logo: string | null; coin?: string }

/** What the menu offers: something to put into the message, or (a few commands) something to do right here. */
export interface Pick {
  key: string;
  group: string;
  label: string;
  sub: string;
  /** Replaces what was typed after @ or /. */
  insert?: string;
  /** Done at once instead of written: a fresh chat, the settings, a page. */
  run?: "new" | "settings" | "plans" | "improve";
  face?: string;
  logo?: string | null;
  /** A perp's coin: drawn with its own mark. */
  coin?: string;
  letter?: string;
  /** One of Brokerage's apps. */
  app?: AppTag;
}

const COMMANDS: Pick[] = [
  { key: "c-balance", group: "Ask", label: "/balance", sub: "Every app's balance, read fresh", insert: "/balance " },
  { key: "c-movers", group: "Ask", label: "/movers", sub: "What moved most today", insert: "/movers " },
  { key: "c-research", group: "Ask", label: "/research", sub: "A full look at a token, stock or prediction", insert: "/research " },
  { key: "c-bet", group: "Trade", label: "/bet", sub: "A prediction bet, funding Predictions first if needed", insert: "/bet " },
  { key: "c-long", group: "Trade", label: "/long", sub: "Go long on a perp or stock", insert: "/long " },
  { key: "c-short", group: "Trade", label: "/short", sub: "Go short on a perp or stock", insert: "/short " },
  { key: "c-buy", group: "Trade", label: "/buy", sub: "Buy a token on Spot", insert: "/buy " },
  { key: "c-sell", group: "Trade", label: "/sell", sub: "Sell a token on Spot", insert: "/sell " },
  { key: "c-fund", group: "Money", label: "/fund", sub: "Move money from your balance into an app", insert: "/fund " },
  { key: "c-send", group: "Money", label: "/send", sub: "Send money out (you approve it first)", insert: "/send " },
  { key: "c-routine", group: "Agent", label: "/routine", sub: "Make something run on a schedule", insert: "/routine " },
  { key: "c-remember", group: "Agent", label: "/remember", sub: "Teach it something for next time", insert: "/remember " },
  { key: "c-new", group: "Here", label: "/new", sub: "Start a fresh chat", run: "new" },
  { key: "c-settings", group: "Here", label: "/settings", sub: "This agent's settings", run: "settings" },
  { key: "c-plans", group: "Here", label: "/plans", sub: "Your Stars, plans and usage", run: "plans" },
  { key: "c-improve", group: "Here", label: "/improve", sub: "Self Improvement", run: "improve" },
];

/** The @ or / word being typed at the caret, if any: where it starts, and what follows the sign. */
function triggerAt(text: string, caret: number): { sign: "@" | "/"; start: number; query: string } | null {
  let i = caret;
  while (i > 0 && !/\s/.test(text[i - 1])) i--;
  const word = text.slice(i, caret);
  if (word.length === 0 || word.length > 40) return null;
  const sign = word[0];
  if (sign === "@") return { sign, start: i, query: word.slice(1) };
  // A command only at the start of the message, so a date or a path never opens the menu.
  if (sign === "/" && text.slice(0, i).trim() === "") return { sign, start: i, query: word.slice(1) };
  return null;
}

/**
 * The menu the chat box opens on @ and /: teammates, their chats and markets for @; commands for /. Arrow keys move,
 * Enter or Tab picks, Escape closes; a click picks too. Picking writes into the message (or, for a few commands,
 * does it at once).
 */
export function useMentions({ agent, members, text, setText, ta, onRun, off }: {
  agent: AgentView | null;
  /** In a room: its agents, offered first. */
  members?: string[];
  text: string;
  setText: (t: string) => void;
  ta: React.RefObject<HTMLTextAreaElement | null>;
  onRun: (run: NonNullable<Pick["run"]>) => void;
  off?: boolean;
}) {
  const { api } = useBunker();
  const [caret, setCaret] = useState(0);
  const [closed, setClosed] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [team, setTeam] = useState<AgentView[] | null>(null);
  const [connectors, setConnectors] = useState<ConnectorView[] | null>(null);
  const [markets, setMarkets] = useState<{ q: string; list: Market[] } | null>(null);
  const trig = off ? null : triggerAt(text, caret);
  const id = trig ? `${trig.sign}${trig.start}` : null;
  const open = !!trig && closed !== id;

  // The team and the connectors, once, the first time @ is typed.
  useEffect(() => {
    if (!open || trig?.sign !== "@" || team) return;
    api<TeamView>("/api/harness/agents").then((r) => setTeam(r.agents), () => setTeam([]));
    api<ConnectorsAnswer>("/api/harness/connectors").then((r) => setConnectors(r.connectors), () => setConnectors([]));
  }, [open, trig?.sign, team, api]);
  // Markets as the person types (a short pause first, so typing isn't a request per key).
  const q = trig?.sign === "@" ? trig.query : null;
  useEffect(() => {
    if (!open || q == null) return;
    let dead = false;
    const t = setTimeout(() => {
      api<{ markets: Market[] }>(`/api/harness/suggest?q=${encodeURIComponent(q)}`).then((r) => { if (!dead) setMarkets({ q, list: r.markets }); }, () => {});
    }, 180);
    return () => { dead = true; clearTimeout(t); };
  }, [open, q, api]);

  const picks = useMemo<Pick[]>(() => {
    if (!trig || !open) return [];
    const want = trig.query.toLowerCase();
    if (trig.sign === "/") return COMMANDS.filter((c) => c.label.slice(1).startsWith(want));
    // In a room its own people come first; elsewhere, everyone but the agent itself.
    const others = (team ?? []).filter((x) => x.id !== agent?.id).sort((x, y) => Number(!!members?.includes(y.id)) - Number(!!members?.includes(x.id)));
    const named = others.filter((x) => !want || x.name.toLowerCase().startsWith(want.replace(/'s.*$/, "")));
    const out: Pick[] = [
      ...named.slice(0, members ? 6 : 4).map((x): Pick => ({ key: `a-${x.id}`, group: members?.includes(x.id) ? "In this room" : "Agents", label: x.name, sub: members?.includes(x.id) ? `Ask ${x.name} here` : x.title || "Hand them part of this", insert: `@${x.name.replace(/\s+/g, "")} `, face: lookSrc(x.look) })),
      ...named.slice(0, 4).map((x): Pick => ({ key: `t-${x.id}`, group: "Chats", label: `${x.name}'s chat`, sub: "Bring in what was said there", insert: `@${x.name.replace(/\s+/g, "")}'s chat `, face: lookSrc(x.look) })),
      // Where to do it: one of Brokerage's apps, or one of the owner's connectors.
      ...APP_TAGS.filter((x) => !want || x.label.toLowerCase().startsWith(want)).map((x): Pick => ({ key: `p-${x.id}`, group: "Apps", label: x.label, sub: x.sub, insert: `@${x.label} `, app: x.id })),
      ...(connectors ?? []).filter((c) => !want || c.name.toLowerCase().replace(/\s+/g, "").startsWith(want)).slice(0, 4).map((c): Pick => ({
        key: `x-${c.id}`, group: "Connectors", label: c.name, sub: c.where === "computer" ? "On this computer" : c.host, insert: `@${c.name.replace(/\s+/g, "")} `,
        logo: connectorLogo(c), letter: (c.name.trim()[0] ?? "·").toUpperCase(),
      })),
    ];
    const fresh = markets && markets.q === trig.query ? markets.list : [];
    for (const m of fresh.slice(0, 8)) {
      out.push({ key: `m-${m.kind}-${m.insert}`, group: "Markets", label: m.label, sub: m.sub, insert: `${m.insert} `, logo: m.logo, coin: m.coin, letter: m.label.replace(/[^A-Za-z0-9]/g, "").charAt(0).toUpperCase() || "·" });
    }
    return out.slice(0, 16);
  }, [trig?.sign, trig?.query, open, team, connectors, markets, agent?.id, members?.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setActive(0); }, [trig?.sign, trig?.query]);

  const choose = (p: Pick) => {
    if (!trig) return;
    const before = text.slice(0, trig.start), after = text.slice(caret);
    if (p.run) {
      setText((before + after).trimStart());
      onRun(p.run);
      return;
    }
    const next = before + (p.insert ?? "") + after.replace(/^\s+/, "");
    rememberTag(p);
    setText(next);
    const at = before.length + (p.insert ?? "").length;
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(at, at); setCaret(at); } });
  };

  /** Keys while the menu is open: true when the menu took the key. */
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || !picks.length) return false;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % picks.length); return true; }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i - 1 + picks.length) % picks.length); return true; }
    if ((e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) || e.key === "Tab") { e.preventDefault(); choose(picks[Math.min(active, picks.length - 1)]); return true; }
    if (e.key === "Escape") { e.preventDefault(); setClosed(id); return true; }
    return false;
  };
  /** The caret moved (typing, a click, the arrow keys): the menu follows it. */
  const track = () => { const el = ta.current; if (el) setCaret(el.selectionStart ?? el.value.length); };

  const menu = open && picks.length ? <MentionMenu picks={picks} active={Math.min(active, picks.length - 1)} onHover={setActive} onPick={choose} /> : null;
  return { menu, onKey, track, open: !!menu };
}

/** The list itself, above the box: grouped, the active row marked, rows picked with a click (focus stays in the box). */
function MentionMenu({ picks, active, onHover, onPick }: { picks: Pick[]; active: number; onHover: (i: number) => void; onPick: (p: Pick) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  return (
    <div className={`mention-menu${picks.every((p) => p.key.startsWith("c-")) ? " is-commands" : ""}`} ref={list} role="listbox" aria-label="Suggestions">
      {picks.map((p, i) => (
        <div key={p.key}>
          {i === 0 || picks[i - 1].group !== p.group ? <div className="mention-group">{p.group}</div> : null}
          <button
            type="button"
            role="option"
            aria-selected={i === active}
            data-i={i}
            className={`mention${i === active ? " is-active" : ""}`}
            onMouseEnter={() => onHover(i)}
            onMouseDown={(e) => { e.preventDefault(); onPick(p); }}
          >
            <span className="mention-mark" aria-hidden>
              {p.face ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.face} alt="" width={24} height={24} />
              ) : p.app ? (
                <AppGlyph app={p.app} size={20} />
              ) : p.coin ? (
                <CoinMark coin={p.coin} name={p.label} size={22} />
              ) : p.logo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.logo} alt="" width={22} height={22} className={p.key.startsWith("x-") ? "mention-logo is-square" : "mention-logo"} />
              ) : p.letter ? (
                <span className="mention-letter">{p.letter}</span>
              ) : null}
            </span>
            <span className="mention-label">{p.label}</span>
            <span className="mention-sub">{p.sub}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

/* ── tags in the owner's words: a teammate, a chat, a market or a bet, an app or a connector, shown as what it is ── */

/** How a tag looks: the mark of what it names, and its name. */
interface TagMark { kind: "agent" | "all" | "market" | "prediction" | "app" | "connector"; label: string; face?: string; coin?: string; logo?: string | null; app?: AppTag }

/** Tags picked from the menu, by what they wrote (this browser's own memory, so a token keeps its logo). */
const TAGS_KEY = "brokerage:tags";
function pickedTags(): Record<string, TagMark> {
  try {
    const v = JSON.parse(localStorage.getItem(TAGS_KEY) ?? "{}") as unknown;
    return v && typeof v === "object" ? (v as Record<string, TagMark>) : {};
  } catch {
    return {};
  }
}
function rememberTag(p: Pick): void {
  const key = (p.insert ?? "").trim();
  if (!key.startsWith("@") || p.key.startsWith("c-")) return;
  const mark: TagMark = p.key.startsWith("a-") || p.key.startsWith("t-")
    ? { kind: "agent", label: p.label, face: p.face }
    : p.app ? { kind: "app", label: p.label, app: p.app }
    : p.key.startsWith("x-") ? { kind: "connector", label: p.label, logo: p.logo ?? null }
    : p.key.startsWith("m-prediction") ? { kind: "prediction", label: p.label, logo: p.logo ?? null }
    : { kind: "market", label: p.label, coin: p.coin, logo: p.logo ?? null };
  try {
    const all = pickedTags();
    delete all[key];
    all[key] = mark;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k];
    localStorage.setItem(TAGS_KEY, JSON.stringify(all));
  } catch { /* a browser that keeps nothing still shows the words */ }
}

/** The team's names and faces, read once a minute at most however many messages ask. */
let teamRead: { at: number; p: Promise<Map<string, { name: string; look: AgentView["look"] }>> } | null = null;
function useTeamFaces(): Map<string, { name: string; look: AgentView["look"] }> | null {
  const { api } = useBunker();
  const [m, setM] = useState<Map<string, { name: string; look: AgentView["look"] }> | null>(null);
  useEffect(() => {
    if (!teamRead || Date.now() - teamRead.at > 60_000) {
      teamRead = {
        at: Date.now(),
        p: api<TeamView>("/api/harness/agents").then(
          (r) => new Map(r.agents.map((a) => [a.name.replace(/\s+/g, "").toLowerCase(), { name: a.name, look: a.look }])),
          () => new Map(),
        ),
      };
    }
    let live = true;
    void teamRead.p.then((x) => { if (live) setM(x); });
    return () => { live = false; };
  }, [api]);
  return m;
}

/** The owner's connectors by name (as tags write it), read once a minute at most however many messages ask. */
let connectorsRead: { at: number; p: Promise<Map<string, TagMark>> } | null = null;
function useConnectorMarks(): Map<string, TagMark> | null {
  const { api } = useBunker();
  const [m, setM] = useState<Map<string, TagMark> | null>(null);
  useEffect(() => {
    if (!connectorsRead || Date.now() - connectorsRead.at > 60_000) {
      connectorsRead = {
        at: Date.now(),
        p: api<ConnectorsAnswer>("/api/harness/connectors").then(
          (r) => new Map(r.connectors.map((c) => [c.name.replace(/\s+/g, "").toLowerCase(), { kind: "connector", label: c.name, logo: connectorLogo(c) }])),
          () => new Map(),
        ),
      };
    }
    let live = true;
    void connectorsRead.p.then((x) => { if (live) setM(x); });
    return () => { live = false; };
  }, [api]);
  return m;
}

/** A tag where a word may start: "@BTC", "@Scout's chat", "@all", or a bet by its title in quotes. */
const TAG = /(^|\s)(@"[^"\n]{1,120}"|@[A-Za-z0-9][\w.:-]*(?:'s chat)?)/g;

function markOf(raw: string, picked: Record<string, TagMark>, team: Map<string, { name: string; look: AgentView["look"] }> | null, connectors: Map<string, TagMark> | null): TagMark | null {
  const hit = picked[raw];
  if (hit) return hit;
  if (raw.toLowerCase() === "@all") return { kind: "all", label: "Everyone" };
  if (raw.startsWith('@"')) return { kind: "prediction", label: raw.slice(2, -1) };
  const chat = raw.endsWith("'s chat");
  const word = (chat ? raw.slice(1, -"'s chat".length) : raw.slice(1)).replace(/[.:]+$/, "");
  const who = team?.get(word.toLowerCase());
  if (who) return { kind: "agent", label: chat ? `${who.name}'s chat` : who.name, face: lookSrc(who.look) };
  if (chat) return null;
  const app = APP_TAGS.find((x) => x.label.toLowerCase() === word.toLowerCase());
  if (app) return { kind: "app", label: app.label, app: app.id };
  const connector = connectors?.get(word.toLowerCase());
  if (connector) return connector;
  const coin = coinWithMark(word);
  return coin ? { kind: "market", label: word.toUpperCase(), coin } : null;
}

function TagBadge({ mark }: { mark: TagMark }) {
  const [broken, setBroken] = useState(false);
  let glyph: ReactNode = null;
  if (mark.face) glyph = <img src={mark.face} alt="" width={18} height={18} className="tag-face" />; // eslint-disable-line @next/next/no-img-element
  else if (mark.app) glyph = <AppGlyph app={mark.app} size={14} />;
  else if (mark.coin && coinWithMark(mark.coin.replace(/^xyz:/i, ""))) glyph = <CoinMark coin={mark.coin} name={mark.label} size={15} />;
  else if (mark.logo && !broken) glyph = <img src={mark.logo} alt="" width={16} height={16} className={mark.kind === "connector" ? "tag-logo is-square" : "tag-logo"} onError={() => setBroken(true)} />; // eslint-disable-line @next/next/no-img-element
  else if (mark.kind === "connector") glyph = <span className="tag-letter" aria-hidden>{(mark.label.trim()[0] ?? "·").toUpperCase()}</span>;
  else if (mark.kind === "prediction") glyph = <PolymarketGlyph size={14} />;
  else if (mark.kind === "all") glyph = <IconDesk size={14} />;
  const label = mark.label.length > 42 ? `${mark.label.slice(0, 41)}…` : mark.label;
  return <span className="tag" title={mark.label}>{glyph}<span className="tag-name">{label}</span></span>;
}

/** The owner's words with each tag shown as what it names: a teammate's face, a coin's mark, the bet's market. */
export function TaggedText({ text }: { text: string }) {
  const team = useTeamFaces();
  const connectors = useConnectorMarks();
  const parts = useMemo(() => {
    if (!text.includes("@")) return null;
    const picked = pickedTags();
    const out: (string | TagMark)[] = [];
    let at = 0;
    for (const m of text.matchAll(TAG)) {
      const raw = m[2];
      const start = (m.index ?? 0) + m[1].length;
      const mark = markOf(raw, picked, team, connectors);
      if (!mark) continue;
      if (start > at) out.push(text.slice(at, start));
      out.push(mark);
      at = start + raw.length;
    }
    if (at < text.length) out.push(text.slice(at));
    return out;
  }, [text, team, connectors]);
  if (!parts) return <>{text}</>;
  return <>{parts.map((p, i) => (typeof p === "string" ? <Fragment key={i}>{p}</Fragment> : <TagBadge key={i} mark={p} />))}</>;
}
