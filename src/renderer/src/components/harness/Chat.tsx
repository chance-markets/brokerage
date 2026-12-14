"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, memo, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, ViewTransition, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ChanceMark } from "@/components/kit/ChanceMark";
import { Dialog } from "@/components/kit/Dialog";
import { WhereMark } from "@/components/kit/Marks";
import { IconBack, IconCheck, IconClose, IconDown, IconMore, IconNext, IconPlus, IconSettings, IconUpRight } from "@/components/kit/house-icons";
import { STAR } from "@/components/kit/live";
import { EASE, Fold, rise, Steady, stillMotion, useRise } from "@/components/kit/motion";
import { Popover } from "@/components/kit/Popover";
import { ASK_KEY } from "@/components/home/HomePrompt";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { agentHref, appName, lookFigure, lookSrc, usd, whenShort, type AgentView, type CallView, type ChatRef, type HeldView, type Look, type MessageView, type RoomView, type TeammateAsk } from "@/lib/harness";
import { AgentEngine } from "./AgentEngine";
import { AgentRules } from "./AgentRules";
import { AgentSettings } from "./AgentSettings";
import { Md } from "./Md";
import { MoveCard } from "./MoveCard";
import { ChatPicture, PictureTray, usePictures } from "./Pictures";
import { TaggedText, useMentions } from "./Mentions";
import { RoomFaces, RoomPeople } from "./Rooms";
import { HoldButton } from "./Hold";
import { CreditsOut, CreditsTopUp, OwnAiOff } from "./Credits";
import { Ideas } from "./Ideas";
import { useChat, type ChatTarget } from "./useChat";

type Starter = NonNullable<AgentView["starter"]>;

/** First things to ask each of the starting team, before their chat has anything in it. */
const OPENERS: Record<Starter, string[]> = {
  chief: ["What do I have right now?", "Move $50 into Perps", "What can you all do for me?"],
  scout: ["What dipped the most today?", "What does Polymarket expect from the Fed?", "Check BONK for me"],
  trader: ["Buy $50 of SOL", "Open a $20 long on ETH", "How are my positions doing?"],
  strategist: ["I think NVIDIA will crash", "I want to bet on private AI", "I think the Fed will raise rates"],
};
/** A visitor's first asks: research they can see answered before signing in, and one trade to show the way in. */
const VISITOR_OPENERS: Record<Starter, string[]> = {
  chief: ["What's moving in crypto today?", "What does Polymarket expect from the Fed?", "What can you all do?"],
  scout: ["What dipped the most today?", "What's hot on Polymarket?", "Check BONK for me"],
  trader: ["Where is funding the highest?", "Is SOL a bounce or a slide?", "Buy $50 of SOL"],
  strategist: ["I think NVIDIA will crash", "I want to bet on private AI", "I think the Fed will raise rates"],
};

/** Calls the chat shows elsewhere (a question, a quiet ending, the way to sign in), never as steps. */
const OWN = new Set(["ask_user", "no_update", "sign_in"]);

/**
 * The chat is showing what comes in as it comes (not what it opened with): a card that shows up now settles into
 * place. A turn that itself settles in says no to its cards, so nothing moves twice.
 */
const Arriving = createContext(false);
/** A card arriving in a turn: up a short way, from its own top-left, where the turn's words begin. */
const CARD = { y: 10, scale: 0.98, origin: "0% 0%" } as const;

function Dots() {
  return (
    <span className="chat-dots" aria-hidden="true">
      {[0, 1, 2].map((i) => <svg key={i} viewBox="0 0 24 24"><path d={STAR} /></svg>)}
    </span>
  );
}

export { HoldButton } from "./Hold";

/** What went into a call, as name and value rows. */
function Inputs({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="io-rows">
      {rows.map(([k, v], i) => (
        <div key={`${i}:${k}`} className="io-row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A call waiting for the owner's yes: who asks, what it does, what goes in, and Allow or Deny. */
function Approve({ call, who, onAnswer }: { call: CallView; who: { name: string; look: Look | null }; onAnswer: (yes: boolean) => void }) {
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const [recipientConfirmed, setRecipientConfirmed] = useState(false);
  // An outside service's call shows everything it sends, open from the start.
  const [open, setOpen] = useState(!!call.source);
  const ref = useRise<HTMLDivElement>(useContext(Arriving), CARD);
  const go = (yes: boolean) => { if (busy) return; setBusy(yes ? "yes" : "no"); onAnswer(yes); };
  const sending = call.app === "wallet";
  const rows = call.input ?? [];
  // Where it happens: Brokerage's app, or the outside service (a connector's, or a page's site) it goes to.
  const where = call.source ?? (call.name.startsWith("x_") ? "A connector you added" : appName(call.app));
  return (
    <div ref={ref} className="approve" role="group" aria-label={`${who.name} needs your yes`}>
      <p className="approve-who">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {who.look ? <img src={lookSrc(who.look)} alt="" width={18} height={18} /> : null}
        {who.name} needs your yes
      </p>
      <p className="approve-what">{call.summary ?? call.title}</p>
      <p className="approve-meta">
        <WhereMark app={call.app} tool={call.name} source={call.source} chain={call.input?.find(([k]) => k === "chain")?.[1]} />
        <span>{where}{call.usd != null ? ` · ${usd(call.usd)}` : ""}</span>
      </p>
      {rows.length ? (
        <>
          <button type="button" className="approve-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            What goes in
            <IconNext className="approve-chev" />
          </button>
          <Fold open={open}><Inputs rows={rows} /></Fold>
        </>
      ) : null}
      <div className="approve-actions">
        {call.name === "send_chance" && !recipientConfirmed
          ? <button type="button" className="pill pill-ink" disabled={!!busy} onClick={() => setRecipientConfirmed(true)}>Confirm recipient</button>
          : sending || call.hold
          ? <HoldButton label={sending ? "Hold to send" : "Hold to allow"} onDone={() => go(true)} />
          : <button type="button" className="pill pill-ink" onClick={() => go(true)} aria-busy={busy === "yes" || undefined}>{busy === "yes" ? <span className="spin" aria-hidden /> : null}Allow</button>}
        <button type="button" className="text-action" onClick={() => go(false)} disabled={!!busy}>Deny</button>
      </div>
    </div>
  );
}

function AskCard({ ask, onAnswer }: { ask: NonNullable<MessageView["ask"]>; onAnswer: (reply: string) => void }) {
  const [other, setOther] = useState("");
  const ref = useRise<HTMLDivElement>(useContext(Arriving), CARD);
  return (
    <div ref={ref} className="ask-card" role="group" aria-label={ask.question}>
      <div className="ask-options">
        {ask.options.map((o) => (
          <button key={o.label} type="button" className="ask-option" onClick={() => onAnswer(o.label)}>
            <span className="ask-option-label">{o.label}</span>
            {o.detail ? <span className="ask-option-detail">{o.detail}</span> : null}
            <IconUpRight />
          </button>
        ))}
      </div>
      <form className="ask-other" onSubmit={(e) => { e.preventDefault(); if (other.trim()) onAnswer(other.trim()); }}>
        <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Something else" maxLength={500} aria-label="Something else" />
        <button type="button" className="text-action is-quiet" onClick={() => onAnswer("")}>Skip</button>
      </form>
    </div>
  );
}

/** A visitor's way in: the agent's line on what it will do, and the button. */
function SignInCard({ line }: { line: string }) {
  const { login } = useBunker();
  const ref = useRise<HTMLDivElement>(useContext(Arriving), CARD);
  return (
    <div ref={ref} className="signin-card">
      <p className="signin-line">{line}</p>
      <button type="button" className="pill pill-chance" onClick={() => login()}><ChanceMark size={18} />Sign in with Chance</button>
    </div>
  );
}

/** What the owner answered a question with, from the call's result. */
const answered = (c: CallView) => (c.state === "done" && c.result?.startsWith("The owner answered: ") ? c.result.slice(20) : null);

/* ── the chat as turns: everything an agent did between two words from anyone else, read as one reply ── */

type Who = { agentId: string; name: string; look: Look | null };
type Row =
  | { kind: "mine"; key: string; text: string; pictures?: string[] }
  | { kind: "turn"; key: string; msgs: MessageView[]; by: Who | null }
  | { kind: "answer"; key: string; text: string }
  | { kind: "from"; key: string; text: string; from: NonNullable<MessageView["from"]> };

function rowsOf(msgs: MessageView[]): Row[] {
  const rows: Row[] = [];
  let turn: MessageView[] = [];
  const flush = () => {
    if (turn.length) rows.push({ kind: "turn", key: turn[0].id, msgs: turn, by: turn[0].by ?? null });
    turn = [];
  };
  for (const m of msgs) {
    if (m.role === "user") {
      flush();
      rows.push(m.from ? { kind: "from", key: m.id, text: m.text, from: m.from } : { kind: "mine", key: m.id, text: m.text, pictures: m.pictures });
      continue;
    }
    if (m.role !== "assistant") continue;
    const prev = turn[turn.length - 1];
    // A routine's report stands on its own (each run's, the same routine's too), so does Brokerage's word on the
    // credits, and in a room each agent's words are its own turn. A run's own steps, in its thread, stay one turn.
    const report = (x: MessageView) => !!x.routine && !x.calls?.length;
    if (prev && ((m.routine ?? null) !== (prev.routine ?? null) || (report(m) && report(prev)) || !!m.credits || !!prev.credits || (m.by?.agentId ?? null) !== (prev.by?.agentId ?? null))) flush();
    turn.push(m);
    const q = m.calls?.find((c) => c.name === "ask_user");
    const reply = q ? answered(q) : null;
    if (reply) {
      flush();
      rows.push({ kind: "answer", key: `${m.id}-reply`, text: reply });
    }
  }
  flush();
  return rows;
}

/** A message a teammate sent this agent: its face and name, then what it asked. */
function FromAgent({ text, from, fresh }: { text: string; from: NonNullable<MessageView["from"]>; fresh: boolean }) {
  const ref = useRise<HTMLDivElement>(fresh, CARD);
  return (
    <div ref={ref} className="from-agent">
      <div className="from-agent-who">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {from.look ? <img src={lookSrc(from.look)} alt="" width={20} height={20} /> : null}
        <span>{from.name} asked</span>
      </div>
      <div className="from-agent-text"><Md text={text} /></div>
    </div>
  );
}

type Item = { kind: "note"; key: string; text: string } | { kind: "step"; key: string; c: CallView; n: number };

/** One step in the open list: what it did, and, opened, what went in and what came back. */
function Step({ i }: { i: Extract<Item, { kind: "step" }> }) {
  const [open, setOpen] = useState(false);
  const rows = i.c.input ?? [];
  const out = i.c.state === "denied" ? "You said no." : i.c.result;
  const more = rows.length > 0 || !!out;
  const head = (
    <>
      {i.c.state === "running" ? <span className="spin" aria-hidden /> : i.c.state === "done" ? <IconCheck /> : <IconClose />}
      <span className="work-text">
        {i.c.summary ?? i.c.title}{i.n > 1 ? <span className="work-times"> ×{i.n}</span> : null}
      </span>
      {more ? <IconNext className="work-chev" /> : null}
    </>
  );
  return (
    <li className={cx("work-step", `is-${i.c.state}`, open && "is-open")}>
      {more ? <button type="button" className="work-step-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{head}</button> : <span className="work-step-head">{head}</span>}
      {more ? (
        <Fold open={open}>
          <div className="work-io">
            {rows.length ? <div className="work-io-part"><span className="work-io-label">In</span><Inputs rows={rows} /></div> : null}
            {out ? <div className="work-io-part"><span className="work-io-label">Out</span><p className="work-out">{out}</p></div> : null}
          </div>
        </Fold>
      ) : null}
    </li>
  );
}

/** The steps of a turn, folded into one line that opens to show each (repeats counted once). */
function Work({ items, live }: { items: Item[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  const steps = items.filter((i): i is Extract<Item, { kind: "step" }> => i.kind === "step");
  const count = steps.reduce((t, s) => t + s.n, 0);
  const running = steps.find((s) => s.c.state === "running");
  const moved = steps.some((s) => s.c.summary);
  const label = running ? (running.c.summary ?? running.c.title)
    : count === 1 ? (steps[0].c.summary ?? steps[0].c.title)
    : count ? (moved ? `${count} steps` : `Looked at ${count} things`) : "Thinking";
  return (
    <div className={`work${open ? " is-open" : ""}`}>
      <button type="button" className="work-sum" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {running || live ? <span className="spin" aria-hidden /> : <IconCheck />}
        <span className="work-label">{label}</span>
        <IconNext className="work-chev" />
      </button>
      <Fold open={open}>
        <ul className="work-list">
          {items.map((i) => i.kind === "note" ? (
            <li key={i.key} className="work-note"><Md text={i.text} /></li>
          ) : <Step key={i.key} i={i} />)}
        </ul>
      </Fold>
    </div>
  );
}

function Turn({ msgs, who, named, routine, live, draft, onAnswer, visitor, fresh }: {
  msgs: MessageView[];
  who: Who;
  /** The routine whose run this is, by name. */
  routine?: string | null;
  /** In a room: say whose turn it is. */
  named: boolean;
  live: boolean;
  draft: string;
  onAnswer: (id: string, a: { approve: boolean } | { reply: string }) => void;
  visitor: boolean;
  /** It came in just now (not one the chat opened with, nor the same turn taking over from "thinking"). */
  fresh: boolean;
}) {
  const ref = useRise<HTMLDivElement>(fresh, { y: 10, origin: "0% 0%" });
  const arriving = useContext(Arriving) && !fresh;
  const last = msgs[msgs.length - 1];
  // The last message is the reply, unless the agent is still going from it.
  const final = last && (!live || !last.calls?.length) ? last : null;
  const items: Item[] = [];
  for (const m of msgs) {
    if (m !== final && m.text.trim()) items.push({ kind: "note", key: `${m.id}-note`, text: m.text });
    for (const c of m.calls ?? []) {
      if (OWN.has(c.name) || (c.decision === "ask" && c.state === "pending")) continue;
      const prev = items[items.length - 1];
      if (prev?.kind === "step" && prev.c.title === c.title && !prev.c.summary && !c.summary && prev.c.state === "done" && c.state === "done") prev.n++;
      else items.push({ kind: "step", key: c.id, c, n: 1 });
    }
  }
  const calls = msgs.flatMap((m) => m.calls ?? []);
  // Each money move the turn started, asked about or not, shown until it's through.
  const moves = [...new Set(calls.flatMap((c) => c.moves ?? []))];
  const waiting = calls.filter((c) => c.decision === "ask" && c.state === "pending" && c.name !== "ask_user");
  const signIn = visitor ? calls.find((c) => c.name === "sign_in") : undefined;
  const asking = msgs.find((m) => m.ask && m.calls?.some((c) => c.name === "ask_user" && c.state === "pending"));
  const askCall = asking?.calls?.find((c) => c.name === "ask_user");
  const question = msgs.find((m) => m.ask)?.ask?.question?.trim();
  const text = final?.text.trim() ?? "";
  // A routine's report in its practice week: the trades it would have made, to rate. Chief's word on Stars: the ways on.
  const ideas = msgs.flatMap((m) => m.ideas ?? []);
  const credits = msgs.some((m) => m.credits);
  return (
    <div ref={ref} className={cx("turn", named && "is-named")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {who.look ? <img className="turn-face" src={lookSrc(who.look)} alt="" width={26} height={26} /> : <span className="turn-face" />}
      <div className="turn-body">
        <Arriving.Provider value={arriving}>
          {named ? <span className="turn-who">{who.name}</span> : null}
          {routine ? <span className="turn-routine">{routine}</span> : null}
          {items.length || (live && !draft) ? <Work items={items} live={live && !waiting.length && !asking} /> : null}
          {text ? <Md text={text} /> : null}
          {question && !text.includes(question) ? <Md text={question} /> : null}
          {live && draft ? <Md text={draft} /> : null}
          {ideas.length && !visitor ? <Ideas agentId={who.agentId} ideas={ideas} /> : null}
          {credits && !visitor ? <CreditsTopUp /> : null}
          {moves.map((id) => <MoveCard key={id} id={id} arriving={arriving} />)}
          {waiting.map((c) => <Approve key={c.id} call={c} who={who} onAnswer={(yes) => onAnswer(c.id, { approve: yes })} />)}
          {signIn ? <SignInCard line={signIn.summary ?? "Sign in and I'll take it from there."} /> : null}
          {asking?.ask && askCall ? <AskCard ask={asking.ask} onAnswer={(r) => onAnswer(askCall.id, { reply: r })} /> : null}
        </Arriving.Provider>
      </div>
    </div>
  );
}

/**
 * A teammate's yes or question from work this chat handed it: it waits in the teammate's own chat, and shows here as
 * that teammate's turn, answered the same way (the answer goes to its chat, and it goes on there).
 */
function TeammateWait({ t, onAnswer, fresh }: { t: TeammateAsk; onAnswer: (a: { approve: boolean } | { reply: string }) => void; fresh: boolean }) {
  const ref = useRise<HTMLDivElement>(fresh, { y: 10, origin: "0% 0%" });
  return (
    <div ref={ref} className="turn">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {t.look ? <img className="turn-face" src={lookSrc(t.look)} alt="" width={26} height={26} /> : <span className="turn-face" />}
      <div className="turn-body">
        <Arriving.Provider value={false}>
          {t.ask ? (
            <>
              <span className="turn-who">{t.name} asks</span>
              <Md text={t.ask.question} />
              <AskCard ask={t.ask} onAnswer={(r) => onAnswer({ reply: r })} />
            </>
          ) : <Approve call={t.call} who={{ name: t.name, look: t.look }} onAnswer={(yes) => onAnswer({ approve: yes })} />}
        </Arriving.Provider>
      </div>
    </div>
  );
}

/* ── the header's menus ── */

/** The agent's chats, to move between them, start another, or name or put away the one that's open. */
function ChatSwitcher({ agent, current, onFresh, onRename, onArchive }: {
  agent: AgentView;
  current: ChatRef | null;
  onFresh: () => void;
  onRename: () => void;
  onArchive: () => void;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const chats = agent.chats ?? [];
  const close = (refocus: boolean) => { setOpen(false); if (refocus) btn.current?.focus(); };
  return (
    <>
      <button ref={btn} type="button" className="chat-switch" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        <span>{current?.title ?? "Main chat"}</span>
        <IconDown />
      </button>
      <Popover anchor={btn} open={open} onClose={close} width={320} label={`${agent.name}'s chats`} className="desk-pop">
        <div className="pop-list">
          <button type="button" className="pop-row is-act" onClick={() => { setOpen(false); onFresh(); }}>
            <IconPlus />
            <span className="pop-label">New chat</span>
          </button>
          {chats.map((c) => (
            <Link key={c.id} href={agentHref(agent, c.main ? null : c.id)} className={cx("pop-row", c.id === current?.id && "is-on", c.unread && "is-unread")} onClick={() => setOpen(false)}>
              <span className="pop-tick">{c.id === current?.id ? <IconCheck /> : null}</span>
              <span className="pop-label">{c.title}</span>
              {c.waiting ? <span className="pop-count" aria-label={`${c.waiting} waiting`}>{c.waiting}</span> : <span className="pop-time">{c.last ? whenShort(c.last.at) : ""}</span>}
            </Link>
          ))}
          {current && !current.main && !current.routine ? (
            <div className="pop-foot">
              <button type="button" className="pop-row" onClick={() => { setOpen(false); onRename(); }}><span className="pop-label">Name this chat</span></button>
              <button type="button" className="pop-row" onClick={() => { setOpen(false); onArchive(); }}><span className="pop-label">Put it away</span></button>
            </div>
          ) : null}
        </div>
      </Popover>
    </>
  );
}

/** A room's menu: its people, its name, putting it away. */
function RoomMenu({ onPeople, onRename, onArchive }: { onPeople: () => void; onRename: () => void; onArchive: () => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className="chat-gear" aria-label="The room's options" aria-expanded={open} onClick={() => setOpen((o) => !o)}><IconMore /></button>
      <Popover anchor={btn} open={open} onClose={(r) => { setOpen(false); if (r) btn.current?.focus(); }} width={240} align="right" label="The room's options" className="desk-pop">
        <div className="pop-list">
          <button type="button" className="pop-row" onClick={() => { setOpen(false); onPeople(); }}><span className="pop-label">Who&apos;s in it</span></button>
          <button type="button" className="pop-row" onClick={() => { setOpen(false); onRename(); }}><span className="pop-label">Rename</span></button>
          <button type="button" className="pop-row" onClick={() => { setOpen(false); onArchive(); }}><span className="pop-label">Put it away</span></button>
        </div>
      </Popover>
    </>
  );
}

/** One line to name something (a chat, a room). */
function NameDialog({ open, title, value, onClose, onSave }: { open: boolean; title: string; value: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setV(value); setErr(null); } }, [open, value]);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (!v.trim() || busy) return;
    setBusy(true);
    try { await onSave(v.trim()); onClose(); } catch (x) { setErr(x instanceof Error ? x.message : "That didn't save."); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title={title} className="name-dialog">
      <form className="name-form" onSubmit={(e) => void go(e)}>
        <input className="input" value={v} onChange={(e) => setV(e.target.value)} maxLength={60} aria-label={title} autoFocus />
        {err ? <p className="form-error" role="alert">{err}</p> : null}
        <button type="submit" className="pill pill-ink" disabled={!v.trim() || busy} aria-busy={busy || undefined}>{busy ? <span className="spin" aria-hidden /> : null}Save</button>
      </form>
    </Dialog>
  );
}

/** What's happening, just over the box: who's working, whose turn it is in a room, what waits for the owner. */
/**
 * What the owner's computer holds for them in this chat's turn, in a line: a yes first (its agent's), else the latest
 * question. Only the computer can take the answer, since the turn runs there.
 */
function heldLine(held: HeldView[]): { who: HeldView; line: string } | null {
  const yes = held.filter((h) => h.kind === "yes").pop();
  const who = yes ?? held[held.length - 1];
  if (!who) return null;
  return { who, line: yes ? `${who.name} is waiting for your yes on your computer` : `${who.name} is asking you something on your computer` };
}

/** In a room, who answers the owner's words first: the first agent they name (as the room does), else the lead. */
function dueFirst(room: RoomView, words: string): RoomView["members"][number] | null {
  const low = words.toLowerCase();
  const at = (name: string) => [`@${name.toLowerCase()}`, `@${name.toLowerCase().replace(/\s+/g, "")}`].map((k) => low.indexOf(k)).filter((i) => i >= 0);
  const named = room.members.map((m) => ({ m, i: Math.min(...at(m.name), Infinity) })).filter((x) => Number.isFinite(x.i)).sort((x, y) => x.i - y.i);
  return named[0]?.m ?? room.members[0] ?? null;
}

/** A message the owner wrote while the agents worked: shown faded where it will go, until it does. */
function QueuedMessage({ q, onRemove, fresh }: { q: { text: string; pictures: string[] }; onRemove: () => void; fresh: boolean }) {
  const ref = useRise<HTMLDivElement>(fresh, MINE);
  return (
    <div ref={ref} className="mine is-queued">
      {q.pictures.length ? <div className="mine-pics">{q.pictures.map((p) => <ChatPicture key={p.slice(0, 64)} src={p} />)}</div> : null}
      {q.text ? <p className="bubble"><TaggedText text={q.text} /></p> : null}
      <p className="queued-line">
        <span>Queued</span>
        <button type="button" className="text-action is-inline" onClick={onRemove}>Remove</button>
      </p>
    </div>
  );
}

/** The owner's words, in their bubble. Sent just now, they settle in from the box below. */
const MINE = { y: 16, scale: 0.96, origin: "100% 100%", ms: 300 } as const;

/** No pictures: one list for every message without them, so a bubble that didn't change isn't drawn again. */
const NO_PICTURES: string[] = [];

/**
 * The owner's words. One sent from a chat's opening questions carries the question's name (`fly`): the question flies
 * up into the conversation as the welcome gives way. Drawn again only when what it shows changes.
 */
const Mine = memo(function Mine({ text, pictures, fresh, fly }: { text: string; pictures: string[]; fresh: boolean; fly: string | null }) {
  const ref = useRise<HTMLDivElement>(fresh && !fly, MINE);
  const bubble = text ? <p className="bubble"><TaggedText text={text} /></p> : null;
  return (
    <div ref={ref} className="mine">
      {pictures.length ? <div className="mine-pics">{pictures.map((p) => <ChatPicture key={p.slice(0, 64)} src={p} />)}</div> : null}
      {bubble && fly ? <ViewTransition name={fly} share="ask-fly" default="none">{bubble}</ViewTransition> : bubble}
    </div>
  );
});

/** Something that went wrong, or the way past it: it settles in under the conversation when it shows up. */
function Trouble({ arriving, children }: { arriving: boolean; children: ReactNode }) {
  const ref = useRise<HTMLDivElement>(arriving, { y: 8, origin: "0% 0%" });
  return <div ref={ref} className="chat-trouble">{children}</div>;
}

function Status({ who, line, arriving }: { who: { look: Look | null } | null; line: ReactNode; arriving: boolean }) {
  const ref = useRise<HTMLParagraphElement>(arriving, { y: 6, origin: "0% 100%", ms: 220 });
  return (
    <p ref={ref} className="chat-status" aria-live="polite">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {who?.look ? <img src={lookSrc(who.look)} alt="" width={18} height={18} /> : null}
      <span>{line}</span>
    </p>
  );
}

/** How close to the end still counts as reading the latest. */
const NEAR_END = 96;
/** Each chat drawn gets its own number, so its flying question pairs only with its own bubble, never another chat's. */
let chatsDrawn = 0;
/** Keys that scroll the page, when the person isn't typing. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

/**
 * The page keeps to the latest words while you read them: new words glide it down instead of jumping it, a chat opens
 * at its end, and once you scroll up yourself it stays where you put it until you come back down to the end. Anything
 * else that moves the page meanwhile (the router putting a new page at its top) is put back.
 */
function useFollow() {
  const pinned = useRef(true);
  const placed = useRef(false);
  const raf = useRef(0);
  /** Where the page was last put from here, to tell those scrolls from the person's. */
  const ours = useRef(-1);
  const byHand = useRef(0);
  const dragging = useRef(false);

  const end = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const put = (y: number) => {
    ours.current = Math.round(y);
    window.scrollTo(0, y);
  };
  const halt = () => {
    cancelAnimationFrame(raf.current);
    raf.current = 0;
  };
  const jump = useCallback(() => {
    halt();
    put(end());
  }, []);
  const glide = useCallback(() => {
    if (raf.current) return;
    // Far away (or with less motion asked for), straight there; close by, an easing glide that keeps up with words
    // still arriving.
    if (stillMotion() || end() - window.scrollY > window.innerHeight * 2) return jump();
    let last = performance.now();
    const step = (now: number) => {
      raf.current = 0;
      if (!pinned.current) return;
      const gap = end() - window.scrollY;
      if (gap < 1) return;
      const dt = Math.min(50, now - last);
      last = now;
      put(window.scrollY + Math.max(1, gap * (1 - Math.exp(-dt / 85))));
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }, [jump]);

  useEffect(() => {
    const hand = () => { byHand.current = performance.now(); };
    const unpin = () => { pinned.current = false; halt(); };
    const onWheel = (e: WheelEvent) => { hand(); if (e.deltaY < 0) unpin(); };
    const onTouch = () => { hand(); halt(); };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.("input, textarea, select, [contenteditable]") || !SCROLL_KEYS.has(e.key)) return;
      hand();
      if (UP_KEYS.has(e.key) || (e.key === " " && e.shiftKey)) unpin();
    };
    // The scrollbar, held and dragged.
    const onDown = (e: PointerEvent) => { if (e.target === document.documentElement) { dragging.current = true; hand(); halt(); } };
    const onUp = () => { dragging.current = false; };
    const onScroll = () => {
      if (Math.abs(window.scrollY - ours.current) <= 2) return;
      const gap = end() - window.scrollY;
      if (dragging.current || performance.now() - byHand.current < 600) {
        pinned.current = gap <= NEAR_END;
        if (!pinned.current) halt();
      } else if (pinned.current && placed.current && gap > 1) jump();
    };
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("scroll", onScroll);
      halt();
    };
  }, [jump]);

  return {
    /** What the chat shows changed: the first time it has something, straight to its end; after that, along with it. */
    settle: useCallback((has: boolean) => {
      if (!has) return;
      if (!placed.current) {
        placed.current = true;
        pinned.current = true;
        jump();
      } else if (pinned.current) glide();
    }, [glide, jump]),
    /** The owner sent something: back to the latest, wherever they were. */
    pin: useCallback(() => { pinned.current = true; }, []),
    /** Something in the conversation got taller on its own (a picture loaded): keep up, if reading the latest. */
    grew: useCallback(() => { if (pinned.current && placed.current) glide(); }, [glide]),
  };
}

/** What a row of the conversation is, to tell one that came in just now from one that only changed hands. */
interface Shown {
  items: { key: string; sig: string }[];
  keys: Set<string>;
  /** How many rows show each thing: the same words, an agent's turn. */
  sigs: Map<string, number>;
}
const tally = (items: { sig: string }[]) => {
  const m = new Map<string, number>();
  for (const i of items) m.set(i.sig, (m.get(i.sig) ?? 0) + 1);
  return m;
};
/**
 * The rows that are new since the last time the chat was drawn. A row under a new key that shows what was already
 * there doesn't count: the owner's words once saved (they went in under a stand-in id), a message that waited in the
 * queue going out, an agent's turn taking over from its "thinking" line. The newest rows count first.
 */
function freshRows(items: { key: string; sig: string }[], before: Shown | null): Set<string> {
  const fresh = new Set<string>();
  if (!before) return fresh;
  const room = tally(items);
  for (const [sig, n] of room) room.set(sig, n - (before.sigs.get(sig) ?? 0));
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (before.keys.has(it.key)) continue;
    const left = room.get(it.sig) ?? 0;
    if (left > 0) {
      fresh.add(it.key);
      room.set(it.sig, left - 1);
    }
  }
  return fresh;
}

/**
 * A chat: with one agent (its main chat or another of its chats) or a room of several. What they said and did, read
 * turn by turn (steps folded into a line that opens to show what went in and what came back, words in Markdown),
 * what waits for the owner, who's working, and the box to write in. A `visitor` meets the same agents before signing
 * in: a few messages, research only, with the way to sign in whenever something needs an account.
 */
export function Chat({ target, visitor = false, onActivity, onWorking }: { target: ChatTarget; visitor?: boolean; onActivity?: () => void; onWorking?: (working: boolean) => void }) {
  // Drawn as written, not by React Compiler: it reads what it drew last (to tell new rows from old) as it draws.
  "use no memo";
  const { login, api } = useBunker();
  const c = useChat(target, visitor, onActivity);
  useEffect(() => { onWorking?.(c.working); }, [c.working, onWorking]);
  const [text, setText] = useState("");
  // Pictures to go with the next message (pasted, dropped or picked). Visitors write words only.
  const pics = usePictures();
  const pickRef = useRef<HTMLInputElement>(null);
  const [settings, setSettings] = useState(false);
  const [naming, setNaming] = useState(false);
  const [people, setPeople] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const asked = useRef(false);
  const router = useRouter();
  const agentRef = "agent" in target ? target.agent : null;
  const thread = "agent" in target ? target.thread ?? null : null;

  // A prompt sent from home (or the landing) lands in the agent's main chat once it's open.
  useEffect(() => {
    if (!c.chat || asked.current || !agentRef || thread) return;
    asked.current = true;
    try {
      const raw = sessionStorage.getItem(ASK_KEY);
      if (!raw) return;
      const v = JSON.parse(raw) as { to?: string; text?: string; at?: number };
      if (v.to && v.to !== agentRef && v.to !== c.agent?.starter) return;
      sessionStorage.removeItem(ASK_KEY);
      if (v.text && Date.now() - (v.at ?? 0) < 60_000) void c.send(v.text);
    } catch {}
  }, [c.chat, c, agentRef, thread]);

  // The page follows the conversation down while you're at the end of it; scrolled up to read, it stays put.
  const follow = useFollow();
  const count = c.chat?.messages.length ?? 0;
  useLayoutEffect(() => {
    follow.settle(!!c.chat);
  }, [follow, count, c.chat, c.draft, c.working, c.left, c.queued.length, c.error]);
  // A picture in the conversation loading makes it taller after the fact.
  const log = useRef<HTMLDivElement>(null);
  // A chat read for the first time settles into place as its words arrive, instead of popping in.
  const late = useRef(!c.chat);
  useLayoutEffect(() => {
    if (!late.current || !c.chat) return;
    late.current = false;
    rise(log.current, { y: 8, origin: "50% 0%" });
  }, [c.chat]);
  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const grew = follow.grew;
    el.addEventListener("load", grew, true);
    return () => el.removeEventListener("load", grew, true);
  }, [follow]);

  /** The box fits its words, up to a point; after sending, it eases back down instead of snapping. */
  const grow = (o?: { from?: number }) => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    const to = Math.min(el.scrollHeight, 200);
    el.style.height = `${to}px`;
    const from = typeof o === "object" ? o.from ?? 0 : 0;
    if (from - to > 2 && !stillMotion()) el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 220, easing: EASE });
  };
  const fresh = async () => {
    if (!c.agent) return;
    const id = await c.fresh().catch(() => null);
    if (id) router.push(agentHref(c.agent, id));
  };
  // @ and /: teammates (in a room, its people first), their chats, markets and commands, suggested as the owner types.
  const mentions = useMentions({
    agent: c.agent, members: c.room?.members.map((m) => m.id), text, setText, ta, off: visitor,
    onRun: (run) => {
      if (run === "new") void fresh();
      else if (run === "settings") { if (c.agent) setSettings(true); else setPeople(true); }
      else router.push(run === "plans" ? "/agents/plans" : "/agents/improve");
    },
  });
  /** Sends from the chat's opening (a question picked, or the first words typed) let the welcome give way gently. */
  const opening = () => !!c.chat && !c.chat.messages.length && !c.working;
  const send = (words: string, pictures: string[] = []): Promise<boolean> => {
    let sent: Promise<boolean> = Promise.resolve(false);
    const go = () => { sent = c.send(words, pictures); };
    follow.pin();
    if (opening()) startTransition(go);
    else go();
    return sent;
  };
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const words = text.trim();
    const sending = pics.list;
    if (!words && !sending.length) return;
    const from = ta.current?.offsetHeight ?? 0;
    setText("");
    pics.clear();
    requestAnimationFrame(() => grow({ from }));
    const ok = await send(words, sending);
    if (!ok) { setText(words); pics.set(sending); }
  };
  const takeFiles = (files: FileList | null | undefined): boolean => {
    const list = [...(files ?? [])].filter((f) => f.type.startsWith("image/"));
    if (visitor || !list.length) return false;
    void pics.add(list);
    return true;
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentions.onKey(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); }
  };
  const mention = (name: string) => {
    setText((t) => `@${name.replace(/\s+/g, "")} ${t}`.trimEnd() + " ");
    requestAnimationFrame(() => { ta.current?.focus(); grow(); });
  };
  // What the conversation showed when it was last drawn, to tell what's new in it now.
  const shown = useRef<Shown | null>(null);
  const drawn = useRef<{ key: string; sig: string }[]>([]);
  // The owner's words go in under a stand-in id until they're saved. The saved copy keeps the row the words already
  // had, so nothing on screen is drawn again (a picture isn't fetched twice, nothing moving is cut short).
  const keyOf = useRef(new Map<string, string>());
  const [drawnAs] = useState(() => ++chatsDrawn);
  useLayoutEffect(() => {
    if (c.chat) shown.current = { items: drawn.current, keys: new Set(drawn.current.map((i) => i.key)), sigs: tally(drawn.current) };
  });

  if (c.notFound) {
    return (
      <div className="chat">
        <div className="empty">
          <h1 className="t-title">{"room" in target ? "That room isn't here" : visitor ? "That agent isn't here" : "That chat isn't on your team"}</h1>
          <Link href={visitor ? "/" : "/agents"} className="pill pill-ink">{visitor ? "Back to the start" : "See your agents"}</Link>
        </div>
      </div>
    );
  }

  const a = c.agent;
  const room = c.room;
  const msgs = c.chat?.messages ?? [];
  const rows = rowsOf(msgs);
  const tail = rows[rows.length - 1];
  const out = visitor && c.left === 0 && !c.working;
  const openers = a?.starter && !thread ? (visitor ? VISITOR_OPENERS : OPENERS)[a.starter] : null;
  const current = a ? (a.chats ?? []).find((x) => (thread ? x.id === thread : x.main)) ?? null : null;
  const whoOf = (r: Extract<Row, { kind: "turn" }>): Who => r.by ?? (a ? { agentId: a.id, name: a.name, look: a.look } : { agentId: "", name: "An agent", look: null });
  const speaker = room ? room.members.find((m) => m.id === c.speaker) ?? null : null;
  // In a room, who's on it while it works: the agent speaking, else the one the room says is next, else the one the
  // owner's latest words go to first.
  const lastWords = [...msgs].reverse().find((m) => m.role === "user" && !m.from)?.text ?? "";
  const upNext = room && c.working ? speaker ?? room.members.find((m) => m.id === room.next) ?? dueFirst(room, lastWords) : null;
  const working: Who | null = c.working ? (room ? (upNext ? { agentId: upNext.id, name: upNext.name, look: upNext.look } : null) : a ? { agentId: a.id, name: a.name, look: a.look } : null) : null;
  // The live turn is the tail's when the agent speaking now wrote it; otherwise a new one starts under it.
  const liveInTail = c.working && tail?.kind === "turn" && (!room || tail.by?.agentId === c.speaker);
  const pending = msgs.filter((m) => m.calls?.some((k) => k.state === "pending" && k.decision === "ask" && k.name !== "ask_user"));
  // A yes waiting stands over everything else (on the desktop the turn stays open while it waits).
  const waitingFor = pending.length ? (pending[pending.length - 1].by ?? (a ? { agentId: a.id, name: a.name, look: a.look } : null)) : null;
  // Next to it, what the owner's computer holds for them in this chat's turn.
  const held = heldLine(c.chat?.computer ?? []);
  // A teammate this chat handed work to, waiting on the owner in its own chat: its yes first, else its question.
  const teammates = c.chat?.teammates ?? [];
  const teammateWaits = teammates.find((t) => !t.ask) ?? teammates[0] ?? null;
  // The agent at work before its first words are in: a turn of its own, under everything.
  const thinking = c.working && !liveInTail && working ? working : null;
  // The conversation row by row, each with what it shows, to tell what came in just now from what was already there.
  const sigOf = (r: Row): string => r.kind === "turn" ? `t:${whoOf(r).agentId}`
    : r.kind === "from" ? `f:${r.from.name}:${r.text.slice(0, 80)}`
    : `m:${r.text}|${r.kind === "mine" ? r.pictures?.length ?? 0 : 0}`;
  const before = shown.current;
  if (before) {
    const here = new Set(rows.map((r) => r.key));
    const standIns = before.items.filter((x) => x.key.startsWith("local-") && !here.has(x.key));
    for (const r of rows) {
      if (r.kind !== "mine" || r.key.startsWith("local-") || keyOf.current.has(r.key) || before.keys.has(r.key)) continue;
      const at = standIns.findIndex((x) => x.sig === sigOf(r));
      if (at >= 0) keyOf.current.set(r.key, standIns.splice(at, 1)[0].key);
    }
  }
  const rowKey = (r: Row) => keyOf.current.get(r.key) ?? r.key;
  const items = [
    ...(a || room ? rows.map((r) => ({ key: rowKey(r), sig: sigOf(r) })) : []),
    ...(thinking ? [{ key: `live:${thinking.agentId}`, sig: `t:${thinking.agentId}` }] : []),
    ...teammates.map((t) => ({ key: `tw:${t.call.id}`, sig: `tw:${t.call.id}` })),
    ...c.queued.map((q) => ({ key: `q:${q.id}`, sig: `m:${q.text}|${q.pictures.length}` })),
  ];
  drawn.current = items;
  const arrived = freshRows(items, before);
  // Once the chat has shown what it opened with, whatever shows up after settles into place.
  const arriving = shown.current != null;
  // The first words sent from an opening question fly up from it.
  const flyFrom = openers && rows[0]?.kind === "mine" ? openers.indexOf(rows[0].text) : -1;
  const trouble = c.errorKind === "credits" ? <CreditsOut /> : c.errorKind === "own-ai-off" ? (
    <OwnAiOff
      line={c.error}
      onCredits={(always) => {
        const go = () => void c.drive({ credits: true });
        if (always) void api("/api/harness/ai-source", { method: "PATCH", body: { fallback: "credits" } }).then(go, go);
        else go();
      }}
      onWait={() => c.waitForComputer()}
    />
  ) : c.error ? (
    <p className="chat-error" role="alert">
      {c.error}
      {/* In the desktop app: the agent's AI used up its plan, so another can take over from its settings. */}
      {c.errorKind === "ai-out" && c.agent ? <button type="button" className="text-action is-inline" onClick={() => setSettings(true)}>Pick another AI</button> : null}
      <button type="button" className="text-action is-inline" onClick={() => void c.drive()}>Try again</button>
    </p>
  ) : null;
  // A visitor with no messages left answers by signing in: the question waits in the chat that comes with them.
  const answer = (id: string, x: { approve: boolean } | { reply: string }) => {
    if (visitor && c.left === 0 && "reply" in x && x.reply) login();
    else void c.answer(id, x);
  };
  const renameChat = async (name: string) => {
    if (!a || !thread) return;
    const r = await api<{ agent: AgentView }>(`/api/harness/agents/${a.id}/chat`, { body: { action: "rename", thread, title: name } });
    c.setAgent(r.agent);
    onActivity?.();
  };
  const archiveChat = async () => {
    if (!a || !thread) return;
    await api(`/api/harness/agents/${a.id}/chat`, { body: { action: "archive", thread } }).catch(() => null);
    onActivity?.();
    router.push(agentHref(a));
  };
  const renameRoom = async (name: string) => {
    if (!room) return;
    const r = await api<{ room: RoomView }>(`/api/harness/rooms/${room.id}`, { method: "PATCH", body: { name } });
    c.setRoom(r.room);
    onActivity?.();
  };
  const archiveRoom = async () => {
    if (!room) return;
    await api(`/api/harness/rooms/${room.id}`, { method: "DELETE" }).catch(() => null);
    onActivity?.();
    router.push("/agents");
  };

  return (
    <>
    <div className={cx("chat", room && "is-room")}>
      <Steady name="chat-head">
      <header className="chat-head">
        <Link href={visitor ? "/" : "/agents"} className="chat-back" aria-label={visitor ? "Back to the start" : "All agents"}><IconBack /></Link>
        {room ? (
          <>
            <RoomFaces members={room.members} size={36} />
            <div className="chat-who">
              <h1 className="chat-name">{room.name}</h1>
              <button type="button" className="chat-switch" onClick={() => setPeople(true)}>
                <span>{room.members.length} agents{room.members[0] ? `, ${room.members[0].name} leads` : ""}</span>
              </button>
            </div>
            <RoomMenu onPeople={() => setPeople(true)} onRename={() => setNaming(true)} onArchive={() => void archiveRoom()} />
          </>
        ) : a ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="chat-face" src={lookSrc(a.look)} alt="" width={36} height={36} />
            <div className="chat-who">
              <h1 className="chat-name">{a.name}</h1>
              {visitor ? <span className="chat-title">{a.title}</span> : <ChatSwitcher agent={a} current={current} onFresh={() => void fresh()} onRename={() => setNaming(true)} onArchive={() => void archiveChat()} />}
            </div>
            {visitor ? null : (
              <>
                <AgentRules agent={a} />
                <AgentEngine agent={a} />
                <button type="button" className="chat-gear" onClick={() => setSettings((v) => !v)} aria-label={`${a.name}'s settings`} aria-expanded={settings}><IconSettings /></button>
              </>
            )}
          </>
        ) : <span className="chat-who"><span className="chat-name">&nbsp;</span></span>}
      </header>
      </Steady>

      <div ref={log} className="chat-log" aria-live="polite">
        <Arriving.Provider value={arriving}>
          {room && c.chat && !msgs.length && !c.working ? (
            <ViewTransition exit="hello-out" default="none">
              <div className="chat-hello is-room">
                <div className="room-cast">
                  {room.members.map((m) => (
                    <button key={m.id} type="button" className="room-cast-one" onClick={() => mention(m.name)}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={lookFigure(m.look)} alt="" width={72} height={72} />
                      <span className="room-cast-name">{m.name}</span>
                      <span className="room-cast-title">{m.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            </ViewTransition>
          ) : null}
          {a && c.chat && !msgs.length && !c.working ? (
            <ViewTransition exit="hello-out" default="none">
              <div className="chat-hello">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={lookFigure(a.look)} alt="" width={104} height={104} />
                <p className="t-name">{a.name}</p>
                <p className="t-small">{thread ? current?.title ?? "New chat" : a.title}</p>
                {openers?.length && !out ? (
                  <div className="chat-openers">
                    {openers.map((o, i) => (
                      <ViewTransition key={o} name={`ask-${drawnAs}-${i}`} share="ask-fly" default="none">
                        <button type="button" className="ask-option" onClick={() => void send(o)}>
                          <span className="ask-option-label">{o}</span>
                          <IconUpRight />
                        </button>
                      </ViewTransition>
                    ))}
                  </div>
                ) : null}
              </div>
            </ViewTransition>
          ) : null}

          {a || room ? rows.map((r, i) => {
            if (r.kind === "mine" || r.kind === "answer") {
              return <Mine key={rowKey(r)} text={r.text} pictures={r.kind === "mine" ? r.pictures ?? NO_PICTURES : NO_PICTURES} fresh={arrived.has(rowKey(r))} fly={i === 0 && flyFrom >= 0 ? `ask-${drawnAs}-${flyFrom}` : null} />;
            }
            if (r.kind === "from") return <FromAgent key={r.key} text={r.text} from={r.from} fresh={arrived.has(r.key)} />;
            const isTail = i === rows.length - 1;
            const prev = rows[i - 1];
            // In a room, the name shows when the speaker changes.
            const named = !!room && !(prev?.kind === "turn" && prev.by?.agentId === r.by?.agentId);
            const routine = r.msgs[0]?.routine ? a?.routines.find((x) => x.id === r.msgs[0].routine)?.name ?? "A routine" : null;
            return <Turn key={r.key} msgs={r.msgs} who={whoOf(r)} named={named} routine={routine} live={isTail && liveInTail} draft={isTail && liveInTail ? c.draft : ""} onAnswer={answer} visitor={visitor} fresh={arrived.has(r.key)} />;
          }) : null}

          {thinking ? <Turn key={`live:${thinking.agentId}`} msgs={[]} who={thinking} named={!!room} live draft={c.draft} onAnswer={() => {}} visitor={visitor} fresh={arrived.has(`live:${thinking.agentId}`)} /> : null}
          {teammates.map((t) => <TeammateWait key={t.call.id} t={t} onAnswer={(x) => void c.answerTeammate(t, x)} fresh={arrived.has(`tw:${t.call.id}`)} />)}
          {c.queued.map((q) => <QueuedMessage key={q.id} q={q} onRemove={() => c.unqueue(q.id)} fresh={arrived.has(`q:${q.id}`)} />)}
          {trouble ? <Trouble key={`${c.errorKind ?? ""}:${c.error ?? ""}`} arriving={arriving}>{trouble}</Trouble> : null}
        </Arriving.Provider>
      </div>

      <Steady name="chat-box">
      {out ? (
        <div className="chat-out">
          <p className="chat-out-line">Sign in to keep going, with 500 free Stars for your agents. This chat comes with you.</p>
          <button type="button" className="pill pill-chance" onClick={() => login()}><ChanceMark size={18} />Sign in with Chance</button>
        </div>
      ) : (
        <form
          className="chat-compose"
          onSubmit={(e) => void submit(e)}
          onDragOver={(e) => { if (!visitor && [...e.dataTransfer.items].some((i) => i.type.startsWith("image/"))) e.preventDefault(); }}
          onDrop={(e) => { if (takeFiles(e.dataTransfer.files)) e.preventDefault(); }}
        >
          {waitingFor ? <Status who={waitingFor} arriving={arriving} line={`${waitingFor.name} is waiting for your yes`} />
            : teammateWaits ? <Status who={teammateWaits} arriving={arriving} line={teammateWaits.ask ? `${teammateWaits.name} is asking you something` : `${teammateWaits.name} is waiting for your yes`} />
            : held ? <Status who={held.who} arriving={arriving} line={held.line} />
            : working ? <Status who={working} arriving={arriving} line={<>{room ? `${working.name} is thinking` : `${working.name} is working`}<Dots /></>} />
            : c.away ? <Status who={a ?? null} arriving={arriving} line={<>{c.away === "answering" ? "Your computer is answering" : "Waiting for your computer"}<Dots /></>} />
            : visitor && c.left != null ? <p className="chat-left" aria-live="polite">{c.left === 1 ? "1 free message left" : `${c.left} free messages left`}</p> : null}
          {mentions.menu}
          <PictureTray list={pics.list} onRemove={pics.remove} />
          {pics.error ? <p className="form-error pic-error" role="alert">{pics.error}</p> : null}
          <div className="chat-compose-row">
            {visitor ? null : (
              <>
                <button type="button" className="chat-attach" onClick={() => pickRef.current?.click()} aria-label="Add a picture" disabled={pics.list.length >= 4}>
                  <IconPlus />
                </button>
                <input ref={pickRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden onChange={(e) => { takeFiles(e.target.files); e.target.value = ""; }} />
              </>
            )}
            <label className="sr-only" htmlFor="chat-text">Message {room?.name ?? a?.name ?? "your agent"}</label>
            <textarea
              ref={ta}
              id="chat-text"
              rows={1}
              value={text}
              placeholder={room ? `Message ${room.name}` : a ? `Message ${a.name}` : "Message"}
              onChange={(e) => { setText(e.target.value); mentions.track(); requestAnimationFrame(() => grow()); }}
              onKeyDown={onKey}
              onPaste={(e) => { if (takeFiles(e.clipboardData?.files)) e.preventDefault(); }}
              onKeyUp={mentions.track}
              onClick={mentions.track}
              onBlur={() => setTimeout(mentions.track, 0)}
              aria-expanded={mentions.open}
              aria-autocomplete="list"
              maxLength={visitor ? 2_000 : 8_000}
            />
            <button type="submit" className="chat-send" aria-label="Send" disabled={!text.trim() && !pics.list.length}>
              {c.working && !text.trim() && !pics.list.length ? <span className="spin" aria-hidden /> : <IconUpRight />}
            </button>
          </div>
        </form>
      )}
      </Steady>
    </div>
    {a && !visitor ? <AgentSettings open={settings} agent={a} onClose={() => setSettings(false)} onSaved={(n) => c.setAgent(n)} onFresh={() => void fresh()} /> : null}
    {room ? <RoomPeople open={people} onClose={() => setPeople(false)} room={room} onDone={(r) => { c.setRoom(r.room); setPeople(false); onActivity?.(); }} /> : null}
    <NameDialog
      open={naming}
      title={room ? "Name the room" : "Name this chat"}
      value={room ? room.name : current && !current.main ? current.title : ""}
      onClose={() => setNaming(false)}
      onSave={room ? renameRoom : renameChat}
    />
    </>
  );
}
