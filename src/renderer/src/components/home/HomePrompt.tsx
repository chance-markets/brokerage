"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { IconUpRight } from "@/components/kit/house-icons";
import { LivePuffArt } from "@/components/kit/LivePuffArt";
import { LivePuff, burst, caretPoint, drift, onFrame, pointer, pointerFresh, rand, spark, type LiveWho, type Point } from "@/components/kit/live";

/** Examples typed and erased in the empty field, the way someone thinks out loud. */
const EXAMPLES = [
  "I think NVIDIA will crash",
  "Buy $50 of SOL for me",
  "What's moving in crypto today?",
  "Bet on the Fed raising rates",
  "I want to bet on private AI",
  "Watch BTC and tell me if it drops 5%",
];

/** A starter: its words (or `ask`, when what's sent says more), the puff that reacts to it, the agent that takes it. */
export interface Start { text: string; who: LiveWho; to: AskTo; ask?: string }

/** Starters, each taken by the agent it suits; the puff that stands for it reacts when it's pointed at. */
const STARTERS: Start[] = [
  { text: "What's moving today?", who: "scout", to: "scout" },
  { text: "Buy $50 of SOL", who: "trader", to: "trader" },
  { text: "I think NVIDIA will crash", who: "chief", to: "strategist" },
];

const CREW: { who: LiveWho; size: number }[] = [
  { who: "scout", size: 92 },
  { who: "chief", size: 112 },
  { who: "trader", size: 92 },
];

export type AskTo = "chief" | "scout" | "trader" | "strategist";
/** Where the home prompt leaves what was asked for the agents' page to pick up (this tab only). */
export const ASK_KEY = "brokerage:ask";

/**
 * Home's prompt: the team stands on the field like figures on a shelf, watching the pointer, then the words while
 * they're typed. Its edge carries a slow sheen of its own that leans a little toward the pointer inside it. Sending
 * opens the chat with the agent it's for: Chief for anything typed, a starter's own agent for a starter.
 */
export function HomePrompt({ starters = STARTERS, examples = EXAMPLES }: { starters?: Start[]; examples?: string[] } = {}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLFormElement>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const ghost = useRef<HTMLSpanElement>(null);
  const crew = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const puffs = useRef<LivePuff[]>([]);
  const st = useRef({ focus: false, hover: null as HTMLElement | null, glance: new Map<LivePuff, { until: number; at: LivePuff | null; dx: number; dy: number }>() });

  useEffect(() => {
    const host = crew.current, form = field.current, area = ta.current, g = ghost.current;
    if (!host || !form || !area || !g) return;
    puffs.current = [...host.querySelectorAll<HTMLElement>(".lp")].map((el) => new LivePuff(el, el.dataset.who as LiveWho));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let shown = "", phase: "type" | "hold" | "erase" = "type", at = 0, index = 0;
    let spin = rand(0, 360), sheen = 0.32;
    if (still) g.textContent = examples[0];

    const target = (p: LivePuff, t: number): Point => {
      const s = st.current;
      if (s.hover) { const r = s.hover.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }
      if (s.focus) return caretPoint(area);
      if (pointerFresh(4000)) return { x: pointer.x, y: pointer.y };
      // Nobody around: now and then they glance at each other, or about.
      let gl = s.glance.get(p);
      if (!gl || t > gl.until) {
        const others = puffs.current.filter((q) => q !== p);
        gl = { until: t + rand(1400, 3200), at: Math.random() < 0.45 ? others[Math.floor(Math.random() * others.length)] ?? null : null, dx: rand(-260, 260), dy: rand(-160, 120) };
        s.glance.set(p, gl);
      }
      if (gl.at) return gl.at.center();
      const c = p.center();
      return { x: c.x + gl.dx, y: c.y + gl.dy };
    };

    return onFrame((t, dt) => {
      const r = form.getBoundingClientRect();
      if (r.bottom < -200 || r.top > innerHeight + 200) return;
      for (const p of puffs.current) p.step(dt, target(p, t));
      // The edge: a slow sheen round the field, pulled gently toward a pointer inside it.
      const inside = pointerFresh(2500) && pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom;
      if (!still) {
        spin += dt * 22;
        if (inside) {
          const want = (Math.atan2(pointer.x - (r.left + r.width / 2), -(pointer.y - (r.top + r.height / 2))) * 180) / Math.PI - 46;
          spin += (((want - spin + 540) % 360) - 180) * Math.min(1, dt * 0.9);
        }
      }
      sheen += ((inside ? 0.46 : st.current.focus ? 0.4 : 0.32) - sheen) * Math.min(1, dt * 3);
      form.style.setProperty("--spin", `${(((spin % 360) + 360) % 360).toFixed(2)}deg`);
      form.style.setProperty("--sheen-a", `${(sheen * 100).toFixed(1)}%`);
      // The example, typed and erased while the field is empty.
      if (!still && !area.value) {
        const full = examples[index % examples.length];
        if (phase === "type" && t - at > 42) {
          at = t; shown = full.slice(0, shown.length + 1);
          if (shown === full) { phase = "hold"; at = t; }
        } else if (phase === "hold" && t - at > 2300) { phase = "erase"; at = t; }
        else if (phase === "erase" && t - at > 18) {
          at = t; shown = shown.slice(0, -1);
          if (!shown) { phase = "type"; index++; }
        }
        if (g.textContent !== shown) g.textContent = shown;
      }
    });
  }, [examples]);

  const grow = () => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  };

  const onInput = (v: string) => {
    setText(v);
    requestAnimationFrame(grow);
    const area = ta.current, l = layer.current;
    if (!v || !area || !l) return;
    // Each keystroke throws stars from the caret: one or two to whoever catches them (a little hop when one lands),
    // now and then one that wanders off on its own.
    const c = caretPoint(area);
    const n = Math.random() < 0.28 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      const p = puffs.current[Math.floor(Math.random() * puffs.current.length)];
      if (p) void spark(l, c, p.center(), i * rand(40, 120), rand(0.55, 1.15)).then(() => p.hop(rand(50, 95)));
    }
    if (Math.random() < 0.18) drift(l, c, rand(0, 80));
    puffs.current.forEach((q, i) => setTimeout(() => q.pulse(null, Math.random() < 0.5 ? "o" : null, 160), i * 40));
  };

  const go = (ask: string, to: AskTo) => {
    if (busy) return;
    setBusy(true);
    const l = layer.current, send = field.current?.querySelector<HTMLButtonElement>(".ask-send");
    if (l && send) {
      const b = send.getBoundingClientRect();
      const origin = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      burst(l, origin, 10);
      const chief = puffs.current.find((p) => p.who === "chief");
      if (chief) for (let i = 0; i < 5; i++) void spark(l, origin, chief.center(), i * 70, 1.2);
    }
    puffs.current.forEach((p, i) => setTimeout(() => { p.pulse("happy", "open", 1600); p.hop(260); }, i * 90));
    try { sessionStorage.setItem(ASK_KEY, JSON.stringify({ to, text: ask, at: Date.now() })); } catch {}
    setTimeout(() => router.push(`/agents/${to}`), 650);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const ask = text.trim();
    if (!ask) { ta.current?.focus(); return; }
    go(ask, "chief");
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      field.current?.requestSubmit();
    }
  };

  const hover = (el: HTMLElement | null, who?: LiveWho) => {
    st.current.hover = el;
    if (!el || !who) return;
    const owner = puffs.current.find((p) => p.who === who);
    if (owner) { owner.pulse("happy", "open", 650); owner.hop(170); }
  };

  return (
    <section className="ask" aria-label="Ask your team">
      <form ref={field} className="ask-field" onSubmit={submit} noValidate>
        <div ref={crew} className="ask-crew" aria-hidden="true">
          {CREW.map((c) => <LivePuffArt key={c.who} who={c.who} size={c.size} floor />)}
        </div>
        <div className={`ask-text${text ? " has-text" : ""}`}>
          <label className="sr-only" htmlFor="home-ask">Ask your team</label>
          <textarea
            ref={ta}
            id="home-ask"
            className="ask-ta"
            rows={2}
            value={text}
            onChange={(e) => onInput(e.target.value)}
            onKeyDown={onKey}
            onFocus={() => { st.current.focus = true; field.current?.classList.add("focus"); puffs.current.forEach((p) => { p.set("listen"); p.hop(90); }); }}
            onBlur={() => { st.current.focus = false; field.current?.classList.remove("focus"); puffs.current.forEach((p) => p.set("idle")); }}
            autoComplete="off"
            maxLength={2000}
          />
          <span ref={ghost} className="ask-ghost" aria-hidden="true" />
        </div>
        <div className="ask-foot">
          <div className="ask-starts">
            {starters.map((s) => (
              <button
                key={s.text}
                type="button"
                className="ask-start"
                onPointerEnter={(e) => hover(e.currentTarget, s.who)}
                onPointerLeave={() => hover(null)}
                onFocus={(e) => hover(e.currentTarget, s.who)}
                onBlur={() => hover(null)}
                onClick={() => go(s.ask ?? s.text, s.to)}
              >
                <span className="ask-start-text">{s.text}</span>
                <IconUpRight />
              </button>
            ))}
          </div>
          <button type="submit" className="ask-send" aria-label="Send" disabled={!text.trim() || busy} aria-busy={busy || undefined}>
            {busy ? <span className="spin" aria-hidden /> : <IconUpRight />}
          </button>
        </div>
      </form>
      <div ref={layer} className="ask-sparks" aria-hidden="true" />
    </section>
  );
}
