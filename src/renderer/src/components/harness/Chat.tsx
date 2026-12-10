"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ChanceMark } from "@/components/kit/ChanceMark";
import { Dialog } from "@/components/kit/Dialog";
import { IconBack, IconCheck, IconClose, IconDown, IconMore, IconNext, IconPlus, IconSettings, IconUpRight } from "@/components/kit/house-icons";
import { STAR } from "@/components/kit/live";
import { Popover } from "@/components/kit/Popover";
import { ASK_KEY } from "@/components/home/HomePrompt";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { agentHref, appName, lookFigure, lookSrc, rulesWords, usd, whenShort, type AgentView, type CallView, type ChatRef, type HeldView, type Look, type MessageView, type RoomView, type TeammateAsk } from "@/lib/harness";
import { AgentEngine } from "./AgentEngine";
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
  // An outside service's call shows everything it sends, open from the start.
  const [open, setOpen] = useState(!!call.source);
  const go = (yes: boolean) => { if (busy) return; setBusy(yes ? "yes" : "no"); onAnswer(yes); };
  const sending = call.app === "wallet";
  const rows = call.input ?? [];
  // Where it happens: Brokerage's app, or the outside service (a connector's, or a page's site) it goes to.
  const where = call.source ?? (call.name.startsWith("x_") ? "A connector you added" : appName(call.app));
  return (
    <div className="approve" role="group" aria-label={`${who.name} needs your yes`}>
      <p className="approve-who">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {who.look ? <img src={lookSrc(who.look)} alt="" width={18} height={18} /> : null}
        {who.name} needs your yes
      </p>
      <p className="approve-what">{call.summary ?? call.title}</p>
      <p className="approve-meta">{where}{call.usd != null ? ` · ${usd(call.usd)}` : ""}</p>
      {rows.length ? (
        <>
          <button type="button" className="approve-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            What goes in
            <IconNext className="approve-chev" />
          </button>
          {open ? <Inputs rows={rows} /> : null}
        </>
      ) : null}
      <div className="approve-actions">
        {sending || call.hold
          ? <HoldButton label={sending ? "Hold to send" : "Hold to allow"} onDone={() => go(true)} />
          : <button type="button" className="pill pill-ink" onClick={() => go(true)} aria-busy={busy === "yes" || undefined}>{busy === "yes" ? <span className="spin" aria-hidden /> : null}Allow</button>}
        <button type="button" className="text-action" onClick={() => go(false)} disabled={!!busy}>Deny</button>
      </div>
    </div>
  );
}

function AskCard({ ask, onAnswer }: { ask: NonNullable<MessageView["ask"]>; onAnswer: (reply: string) => void }) {
  const [other, setOther] = useState("");
  return (
    <div className="ask-card" role="group" aria-label={ask.question}>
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
  return (
    <div className="signin-card">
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
function FromAgent({ text, from }: { text: string; from: NonNullable<MessageView["from"]> }) {
  return (
    <div className="from-agent">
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
      {open ? (
        <div className="work-io">
          {rows.length ? <div className="work-io-part"><span className="work-io-label">In</span><Inputs rows={rows} /></div> : null}
          {out ? <div className="work-io-part"><span className="work-io-label">Out</span><p className="work-out">{out}</p></div> : null}
        </div>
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
      {open ? (
        <ul className="work-list">
          {items.map((i) => i.kind === "note" ? (
            <li key={i.key} className="work-note"><Md text={i.text} /></li>
          ) : <Step key={i.key} i={i} />)}
        </ul>
      ) : null}
    </div>
  );
}

function Turn({ msgs, who, named, routine, live, draft, onAnswer, visitor }: {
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
}) {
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
  // A routine's report in its practice week: the trades it would have made, to rate. Chief's word on credits: the top-up.
  const ideas = msgs.flatMap((m) => m.ideas ?? []);
  const credits = msgs.some((m) => m.credits);
  return (
    <div className={cx("turn", named && "is-named")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {who.look ? <img className="turn-face" src={lookSrc(who.look)} alt="" width={26} height={26} /> : <span className="turn-face" />}
      <div className="turn-body">
        {named ? <span className="turn-who">{who.name}</span> : null}
        {routine ? <span className="turn-routine">{routine}</span> : null}
        {items.length || (live && !draft) ? <Work items={items} live={live && !waiting.length && !asking} /> : null}
        {text ? <Md text={text} /> : null}
        {question && !text.includes(question) ? <Md text={question} /> : null}
        {live && draft ? <Md text={draft} /> : null}
        {ideas.length && !visitor ? <Ideas agentId={who.agentId} ideas={ideas} /> : null}
        {credits && !visitor ? <CreditsTopUp /> : null}
        {moves.map((id) => <MoveCard key={id} id={id} />)}
        {waiting.map((c) => <Approve key={c.id} call={c} who={who} onAnswer={(yes) => onAnswer(c.id, { approve: yes })} />)}
        {signIn ? <SignInCard line={signIn.summary ?? "Sign in and I'll take it from there."} /> : null}
        {asking?.ask && askCall ? <AskCard ask={asking.ask} onAnswer={(r) => onAnswer(askCall.id, { reply: r })} /> : null}
      </div>
    </div>
  );
}

/**
 * A teammate's yes or question from work this chat handed it: it waits in the teammate's own chat, and shows here as
 * that teammate's turn, answered the same way (the answer goes to its chat, and it goes on there).
 */
function TeammateWait({ t, onAnswer }: { t: TeammateAsk; onAnswer: (a: { approve: boolean } | { reply: string }) => void }) {
  return (
    <div className="turn">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {t.look ? <img className="turn-face" src={lookSrc(t.look)} alt="" width={26} height={26} /> : <span className="turn-face" />}
      <div className="turn-body">
        {t.ask ? (
          <>
            <span className="turn-who">{t.name} asks</span>
            <Md text={t.ask.question} />
            <AskCard ask={t.ask} onAnswer={(r) => onAnswer({ reply: r })} />
          </>
        ) : <Approve call={t.call} who={{ name: t.name, look: t.look }} onAnswer={(yes) => onAnswer({ approve: yes })} />}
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
function QueuedMessage({ q, onRemove }: { q: { text: string; pictures: string[] }; onRemove: () => void }) {
  return (
    <div className="mine is-queued">
      {q.pictures.length ? <div className="mine-pics">{q.pictures.map((p) => <ChatPicture key={p.slice(0, 64)} src={p} />)}</div> : null}
      {q.text ? <p className="bubble"><TaggedText text={q.text} /></p> : null}
      <p className="queued-line">
        <span>Queued</span>
        <button type="button" className="text-action is-inline" onClick={onRemove}>Remove</button>
      </p>
    </div>
  );
}

function Status({ who, line }: { who: { look: Look | null } | null; line: ReactNode }) {
  return (
    <p className="chat-status" aria-live="polite">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {who?.look ? <img src={lookSrc(who.look)} alt="" width={18} height={18} /> : null}
      <span>{line}</span>
    </p>
  );
}

/**
 * A chat: with one agent (its main chat or another of its chats) or a room of several. What they said and did, read
 * turn by turn (steps folded into a line that opens to show what went in and what came back, words in Markdown),
 * what waits for the owner, who's working, and the box to write in. A `visitor` meets the same agents before signing
 * in: a few messages, research only, with the way to sign in whenever something needs an account.
 */
export function Chat({ target, visitor = false, onActivity, onWorking }: { target: ChatTarget; visitor?: boolean; onActivity?: () => void; onWorking?: (working: boolean) => void }) {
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

  // The page follows the conversation down while you're at the bottom of it; scrolled up to read, it stays put.
  const atEnd = useRef(true);
  useEffect(() => {
    const on = () => { atEnd.current = innerHeight + scrollY >= document.documentElement.scrollHeight - 240; };
    addEventListener("scroll", on, { passive: true });
    return () => removeEventListener("scroll", on);
  }, []);
  const count = c.chat?.messages.length ?? 0;
  useLayoutEffect(() => {
    if (atEnd.current) scrollTo({ top: document.documentElement.scrollHeight });
  }, [count, c.chat, c.draft, c.working, c.left, c.queued.length]);

  const grow = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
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
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const words = text.trim();
    const sending = pics.list;
    if (!words && !sending.length) return;
    setText("");
    pics.clear();
    requestAnimationFrame(grow);
    atEnd.current = true;
    const ok = await c.send(words, sending);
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
                <span className="chat-rules">{rulesWords(a)}</span>
                <AgentEngine agent={a} />
                <button type="button" className="chat-gear" onClick={() => setSettings((v) => !v)} aria-label={`${a.name}'s settings`} aria-expanded={settings}><IconSettings /></button>
              </>
            )}
          </>
        ) : <span className="chat-who"><span className="chat-name">&nbsp;</span></span>}
      </header>

      <div className="chat-log" aria-live="polite">
        {room && !msgs.length && !c.working ? (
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
        ) : null}
        {a && !msgs.length && !c.working ? (
          <div className="chat-hello">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={lookFigure(a.look)} alt="" width={104} height={104} />
            <p className="t-name">{a.name}</p>
            <p className="t-small">{thread ? current?.title ?? "New chat" : a.title}</p>
            {openers?.length && !out ? (
              <div className="chat-openers">
                {openers.map((o) => (
                  <button key={o} type="button" className="ask-option" onClick={() => void c.send(o)}>
                    <span className="ask-option-label">{o}</span>
                    <IconUpRight />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {a || room ? rows.map((r, i) => {
          if (r.kind === "mine" || r.kind === "answer") {
            const shown = r.kind === "mine" ? r.pictures ?? [] : [];
            return (
              <div key={r.key} className="mine">
                {shown.length ? <div className="mine-pics">{shown.map((p) => <ChatPicture key={p.slice(0, 64)} src={p} />)}</div> : null}
                {r.text ? <p className="bubble"><TaggedText text={r.text} /></p> : null}
              </div>
            );
          }
          if (r.kind === "from") return <FromAgent key={r.key} text={r.text} from={r.from} />;
          const isTail = i === rows.length - 1;
          const prev = rows[i - 1];
          // In a room, the name shows when the speaker changes.
          const named = !!room && !(prev?.kind === "turn" && prev.by?.agentId === r.by?.agentId);
          const routine = r.msgs[0]?.routine ? a?.routines.find((x) => x.id === r.msgs[0].routine)?.name ?? "A routine" : null;
          return <Turn key={r.key} msgs={r.msgs} who={whoOf(r)} named={named} routine={routine} live={isTail && liveInTail} draft={isTail && liveInTail ? c.draft : ""} onAnswer={answer} visitor={visitor} />;
        }) : null}

        {c.working && !liveInTail && working ? <Turn msgs={[]} who={working} named={!!room} live draft={c.draft} onAnswer={() => {}} visitor={visitor} /> : null}
        {teammates.map((t) => <TeammateWait key={t.call.id} t={t} onAnswer={(x) => void c.answerTeammate(t, x)} />)}
        {c.queued.map((q) => <QueuedMessage key={q.id} q={q} onRemove={() => c.unqueue(q.id)} />)}
        {c.errorKind === "credits" ? <CreditsOut /> : c.errorKind === "own-ai-off" ? (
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
        ) : null}
      </div>

      {out ? (
        <div className="chat-out">
          <p className="chat-out-line">Sign in to keep going. This chat comes with you.</p>
          <button type="button" className="pill pill-chance" onClick={() => login()}><ChanceMark size={18} />Sign in with Chance</button>
        </div>
      ) : (
        <form
          className="chat-compose"
          onSubmit={(e) => void submit(e)}
          onDragOver={(e) => { if (!visitor && [...e.dataTransfer.items].some((i) => i.type.startsWith("image/"))) e.preventDefault(); }}
          onDrop={(e) => { if (takeFiles(e.dataTransfer.files)) e.preventDefault(); }}
        >
          {waitingFor ? <Status who={waitingFor} line={`${waitingFor.name} is waiting for your yes`} />
            : teammateWaits ? <Status who={teammateWaits} line={teammateWaits.ask ? `${teammateWaits.name} is asking you something` : `${teammateWaits.name} is waiting for your yes`} />
            : held ? <Status who={held.who} line={held.line} />
            : working ? <Status who={working} line={<>{room ? `${working.name} is thinking` : `${working.name} is working`}<Dots /></>} />
            : c.away ? <Status who={a ?? null} line={<>{c.away === "answering" ? "Your computer is answering" : "Waiting for your computer"}<Dots /></>} />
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
              onChange={(e) => { setText(e.target.value); mentions.track(); requestAnimationFrame(grow); }}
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
