"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { IconBack } from "@/components/kit/house-icons";
import { LivePuffArt } from "@/components/kit/LivePuffArt";
import { LivePuff, caretPoint, onFrame, pointer, pointerFresh, rand, type LiveWho, type Point } from "@/components/kit/live";
import { Tabs } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { Access, Limits } from "@/harness/types";
import { APPS, usd, type AgentView, type AppId } from "@/lib/harness";
import { TEMPLATES, type Template } from "./templates";

/** The looks anyone can pick (the cast's faces stay theirs). */
const PICKS: LiveWho[] = ["tangerine", "lime", "jade", "cyan", "bubblegum", "peach", "sky", "lilac"];
const LOOK_NAMES: Record<string, string> = { tangerine: "Tangerine", lime: "Lime", jade: "Jade", cyan: "Cyan", bubblegum: "Bubblegum", peach: "Peach", sky: "Sky", lilac: "Lilac" };
const ACCESS_OPTS: { value: Access; label: string }[] = [
  { value: "none", label: "No access" },
  { value: "ask", label: "Ask first" },
  { value: "full", label: "Full access" },
];
const START_ACCESS = Object.fromEntries(APPS.map((a) => [a.id, "ask"])) as Record<AppId, Access>;
const START_LIMITS: Limits = { perTrade: 100, perDay: 500 };

interface Form {
  name: string;
  look: LiveWho;
  instructions: string;
  /** A template's own line; null takes it from what it should do. */
  title: string | null;
  access: Record<AppId, Access>;
  limits: Limits;
  skills: string[];
  /** The template the form still matches, if any. */
  template: string | null;
}

const START: Form = { name: "", look: "lime", instructions: "", title: null, access: START_ACCESS, limits: START_LIMITS, skills: [], template: null };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const matches = (f: Form, t: Template) =>
  f.name === t.name && f.look === t.look && f.instructions === t.instructions && same(f.access, t.access) && same(f.limits, t.limits) && same([...f.skills].sort(), [...t.skills].sort());

const TRAILING = /\s+(?:a|an|and|at|by|for|from|in|into|of|on|or|the|to|with)$/i;
/** The line under its name, from the first clause of what it should do: 48 characters at most, ending on a word. */
function lineOf(text: string): string {
  let s = (text.trim().split(/\n|(?<=[.!?])\s/)[0] ?? "").replace(/[.!?:;,]+$/, "").trim();
  if (s.length > 48) {
    const cut = s.slice(0, 49);
    const comma = cut.lastIndexOf(",");
    s = comma > 20 ? cut.slice(0, comma) : cut.slice(0, Math.max(20, cut.lastIndexOf(" ")));
    while (TRAILING.test(s)) s = s.replace(TRAILING, "");
  }
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** Its rules in one line, the way the owner would say them. */
function rulesLine(access: Record<AppId, Access>, limits: Limits): string {
  const apps = APPS.filter((a) => a.id !== "wallet");
  const full = apps.filter((a) => access[a.id] === "full").map((a) => a.name);
  const ask = apps.filter((a) => (access[a.id] ?? "ask") === "ask").map((a) => a.name);
  if (!full.length && !ask.length) return "Research only: it can't trade or move money";
  const parts: string[] = [];
  if (ask.length === apps.length) parts.push("Asks you before every trade");
  else if (full.length === apps.length) parts.push("Trades on its own in every app");
  else {
    if (full.length) parts.push(`Trades on its own in ${list(full)}`);
    if (ask.length) parts.push(full.length && full.length + ask.length === apps.length ? "asks you first everywhere else" : `${full.length ? "asks" : "Asks"} you first in ${list(ask)}`);
  }
  const { perTrade, perDay } = limits;
  const lim = perTrade != null && perDay != null ? `up to ${usd(perTrade)} a trade and ${usd(perDay)} a day`
    : perTrade != null ? `up to ${usd(perTrade)} a trade`
    : perDay != null ? `up to ${usd(perDay)} a day`
    : "with no dollar limit";
  return `${parts.join(", ")}, ${lim}`;
}

/** Dollars as typed: digits and one point; empty is no limit. */
const dollars = (v: string): number | null => {
  const n = Number(v.replace(/[^\d.]/g, ""));
  return v.trim() === "" || !Number.isFinite(n) || n <= 0 ? null : n;
};

/**
 * Every live puff on the page, run from one loop: eyes on the pointer (or on the words while they're typed), the
 * body leaning after them, a glance about when nobody's around. Puffs come and go with the page; each is found by
 * its element.
 */
function useCrew(stage: RefObject<HTMLElement | null>, typing: RefObject<HTMLTextAreaElement | null>) {
  const crew = useRef(new Map<HTMLElement, LivePuff>());
  useEffect(() => {
    const host = stage.current;
    if (!host) return;
    const map = crew.current;
    const glance = new Map<LivePuff, { until: number; dx: number; dy: number }>();
    const collect = () => {
      const seen = new Set<HTMLElement>();
      host.querySelectorAll<HTMLElement>(".lp").forEach((el) => {
        seen.add(el);
        if (!map.has(el)) map.set(el, new LivePuff(el, el.dataset.who as LiveWho));
      });
      for (const el of [...map.keys()]) if (!seen.has(el)) map.delete(el);
    };
    collect();
    const mo = new MutationObserver(collect);
    mo.observe(host, { childList: true, subtree: true });
    const stop = onFrame((t, dt) => {
      const area = typing.current;
      const caret: Point | null = area && document.activeElement === area ? caretPoint(area) : null;
      for (const [el, p] of map) {
        const r = el.getBoundingClientRect();
        if (r.bottom < -60 || r.top > innerHeight + 60) continue;
        let target: Point;
        if (caret && el.closest(".make-hero, .make-head")) target = caret;
        else if (pointerFresh(4000)) target = { x: pointer.x, y: pointer.y };
        else {
          let g = glance.get(p);
          if (!g || t > g.until) { g = { until: t + rand(1400, 3600), dx: rand(-240, 240), dy: rand(-140, 120) }; glance.set(p, g); }
          target = { x: r.left + r.width / 2 + g.dx, y: r.top + r.height / 2 + g.dy };
        }
        p.step(dt, target, el.closest(".make-hero") ? 1 : 0.6);
      }
    });
    return () => { stop(); mo.disconnect(); map.clear(); };
  }, [stage, typing]);
  const at = useCallback((sel: string): LivePuff | null => {
    const el = stage.current?.querySelector<HTMLElement>(`${sel} .lp`);
    return el ? crew.current.get(el) ?? null : null;
  }, [stage]);
  return at;
}


/**
 * Making an agent on one screen: pick its look, name it, say what it should do, and it joins the team at
 * once. Its rules start safe (it asks before every trade, within $100 a trade and $500 a day) and open with a tap.
 * Ready-made agents wait below to start from. Its first message offers three ways to begin.
 */
export function NewAgent() {
  const { api } = useBunker();
  const router = useRouter();
  const [f, setF] = useState<Form>(START);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLFormElement>(null);
  const what = useRef<HTMLTextAreaElement>(null);
  const puff = useCrew(stage, what);
  const rulesId = useId();

  const title = f.title ?? lineOf(f.instructions);
  const ready = !!f.name.trim() && !!f.instructions.trim() && !busy;

  /** A change to the form: it stops matching a template once it differs from it. */
  const update = (patch: Partial<Form>) => {
    if (busy) return;
    setF((cur) => {
      const next = { ...cur, ...patch };
      const t = TEMPLATES.find((x) => x.id === next.template);
      return { ...next, template: t && matches(next, t) ? t.id : null };
    });
    setErr(null);
  };

  const cheer = (sel: string, v = 200) => {
    const p = puff(sel);
    if (p) { p.pulse("happy", "open", 900); p.hop(v); }
  };

  const pickLook = (look: LiveWho) => {
    update({ look });
    requestAnimationFrame(() => { cheer(".make-hero", 240); cheer(`.make-look[data-look="${look}"]`, 170); cheer(".make-head", 120); });
  };

  const pickTemplate = (t: Template) => {
    if (busy) return;
    setF({ name: t.name, look: t.look as LiveWho, instructions: t.instructions, title: t.title, access: { ...t.access }, limits: { ...t.limits }, skills: [...t.skills], template: t.id });
    setErr(null);
    requestAnimationFrame(() => {
      cheer(".make-hero", 260);
      cheer(`.make-card[data-id="${t.id}"]`, 160);
      // On a short screen the form is out of sight by now: bring its top back, so the pick shows.
      const top = editor.current?.getBoundingClientRect().top ?? 0;
      if (top < 0) stage.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    });
  };

  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setErr(null);
    try {
      const draft = { name: f.name.trim(), title, look: f.look, instructions: f.instructions.trim(), access: f.access, limits: f.limits, skills: f.skills };
      const r = await api<{ agent: AgentView }>("/api/harness/agents", { body: { draft } });
      cheer(".make-hero", 300);
      router.push(`/agents/${r.agent.id}`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "That didn't go through. Try again.");
      setBusy(false);
    }
  };


  return (
    <div className="page make" ref={stage}>
      <header className="make-head">
        <Link href="/agents" className="make-back" aria-label="Agents"><IconBack /></Link>
        <LivePuffArt who={f.look} size={44} />
        <div className="make-who">
          <h1 className="make-name" aria-live="polite">{f.name.trim() || "New agent"}</h1>
          {title ? <span className="make-line">{title}</span> : null}
        </div>
      </header>

      <form ref={editor} className="make-editor" onSubmit={(e) => void make(e)} noValidate>
        <div className="make-hero" aria-hidden="true">
          <LivePuffArt who={f.look} size={152} floor />
        </div>

        <fieldset className="make-looks" disabled={busy}>
          <legend className="sr-only">Look</legend>
          {PICKS.map((l, i) => (
            <button
              key={l}
              type="button"
              className="make-look"
              data-look={l}
              style={{ ["--i" as string]: i }}
              aria-pressed={f.look === l}
              aria-label={LOOK_NAMES[l]}
              onClick={() => pickLook(l)}
            >
              <LivePuffArt who={l} size={58} floor />
            </button>
          ))}
        </fieldset>

        <label className="field">
          <span className="t-label">Name</span>
          <input
            className="input"
            value={f.name}
            maxLength={40}
            autoComplete="off"
            placeholder="Name it"
            disabled={busy}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="t-label">What should it do?</span>
          <textarea
            ref={what}
            className="input area make-what"
            rows={3}
            value={f.instructions}
            maxLength={4000}
            placeholder="Find the coins that fell the most today and tell me if each one looks like a bounce or a slide"
            disabled={busy}
            onFocus={() => puff(".make-hero")?.set("listen")}
            onBlur={() => puff(".make-hero")?.set("idle")}
            onChange={(e) => {
              update({ instructions: e.target.value, title: null });
              puff(".make-hero")?.pulse(null, Math.random() < 0.5 ? "o" : null, 160);
            }}
          />
        </label>

        <div className="make-rules">
          <div className="make-rules-text">
            <span className="t-label">What it may do</span>
            <span className="t-small">{rulesLine(f.access, f.limits)}</span>
          </div>
          <button type="button" className="text-action" aria-expanded={rulesOpen} aria-controls={rulesId} onClick={() => setRulesOpen((o) => !o)}>
            {rulesOpen ? "Done" : "Change"}
          </button>
        </div>

        <div className="make-rules-edit" id={rulesId} hidden={!rulesOpen}>
          <div className="rules">
            {APPS.map((app) => (
              <div key={app.id} className="rule">
                <span className="rule-text"><span className="rule-name">{app.name}</span><span className="rule-sub">{app.line}</span></span>
                <Tabs
                  value={f.access[app.id] ?? "ask"}
                  options={app.id === "wallet" ? ACCESS_OPTS.filter((o) => o.value !== "full") : ACCESS_OPTS}
                  onChange={(v) => update({ access: { ...f.access, [app.id]: v } })}
                  label={`${app.name} access`}
                  size="sm"
                />
              </div>
            ))}
          </div>
          <div className="limits">
            <label className="field"><span className="t-label">Most in one trade</span>
              <span className="money-in"><span aria-hidden="true">$</span><input className="input" inputMode="decimal" placeholder="No limit" value={f.limits.perTrade ?? ""} onChange={(e) => update({ limits: { ...f.limits, perTrade: dollars(e.target.value) } })} /></span>
            </label>
            <label className="field"><span className="t-label">Most in a day</span>
              <span className="money-in"><span aria-hidden="true">$</span><input className="input" inputMode="decimal" placeholder="No limit" value={f.limits.perDay ?? ""} onChange={(e) => update({ limits: { ...f.limits, perDay: dollars(e.target.value) } })} /></span>
            </label>
          </div>
        </div>

        {err ? <p className="form-error make-error" role="alert">{err}</p> : null}
        <button type="submit" className="pill pill-ink pill-lg make-go" disabled={!ready} aria-busy={busy || undefined}>
          {busy ? <span className="spin" aria-hidden /> : null}Add to my team
        </button>
      </form>

      <Suggestions chosen={f.template} disabled={busy} onPick={pickTemplate} />
    </div>
  );
}

const FRICTION = 0.88;
const MIN_SPEED = 0.01;
const MAX_SPEED = 1.75;
const DRAG_START = 8;
const FRAME = 1000 / 60;

/**
 * Agents to start from, in a row that drags like a list on a phone: it keeps going a little when let go, a mouse
 * wheel scrolls it sideways, and its edges fade where there's more to see. A drag never counts as a pick.
 */
function Suggestions({ chosen, disabled, onPick }: { chosen: string | null; disabled: boolean; onPick: (t: Template) => void }) {
  const row = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ back: false, fwd: false });
  const [dragging, setDragging] = useState(false);
  const d = useRef({ id: null as number | null, x0: 0, s0: 0, px: 0, pt: 0, v: 0, moved: false, suppress: false, raf: 0 });

  const fades = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const back = el.scrollLeft > 1, fwd = el.scrollLeft < max - 1;
    setEdges((cur) => (cur.back === back && cur.fwd === fwd ? cur : { back, fwd }));
  }, []);

  const stopGlide = () => {
    if (d.current.raf) cancelAnimationFrame(d.current.raf);
    d.current.raf = 0;
  };

  const glide = () => {
    const el = row.current;
    if (!el || Math.abs(d.current.v) < MIN_SPEED || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let prev = performance.now();
    const move = (t: number) => {
      const elapsed = Math.min(t - prev, FRAME * 2);
      prev = t;
      const before = el.scrollLeft;
      el.scrollLeft += d.current.v * elapsed;
      d.current.v *= FRICTION ** (elapsed / FRAME);
      fades();
      d.current.raf = Math.abs(el.scrollLeft - before) >= 0.1 && Math.abs(d.current.v) >= MIN_SPEED ? requestAnimationFrame(move) : 0;
    };
    d.current.raf = requestAnimationFrame(move);
  };

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    fades();
    const ro = new ResizeObserver(fades);
    ro.observe(el);
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const max = el.scrollWidth - el.clientWidth;
      if (e.deltaY > 0 ? el.scrollLeft >= max - 1 : el.scrollLeft <= 1) return;
      e.preventDefault();
      stopGlide();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener("wheel", wheel); stopGlide(); };
  }, [fades]);

  const down = (e: ReactPointerEvent<HTMLUListElement>) => {
    if (disabled || e.button !== 0 || !row.current) return;
    stopGlide();
    Object.assign(d.current, { id: e.pointerId, x0: e.clientX, s0: row.current.scrollLeft, px: e.clientX, pt: e.timeStamp, v: 0, moved: false });
  };
  const move = (e: ReactPointerEvent<HTMLUListElement>) => {
    const el = row.current, s = d.current;
    if (e.pointerId !== s.id || !el) return;
    const dist = e.clientX - s.x0;
    if (!s.moved && Math.abs(dist) > DRAG_START) {
      s.moved = true;
      setDragging(true);
      el.setPointerCapture(e.pointerId);
    }
    if (!s.moved) return;
    e.preventDefault();
    const elapsed = Math.max(1, e.timeStamp - s.pt);
    const now = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (s.px - e.clientX) / elapsed));
    s.v = s.v * 0.65 + now * 0.35;
    s.px = e.clientX;
    s.pt = e.timeStamp;
    el.scrollLeft = s.s0 - dist;
    fades();
  };
  const up = (e: ReactPointerEvent<HTMLUListElement>) => {
    const el = row.current, s = d.current;
    if (e.pointerId !== s.id || !el) return;
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    s.suppress = s.moved;
    s.id = null;
    const moved = s.moved;
    s.moved = false;
    setDragging(false);
    if (moved && e.type === "pointerup") glide();
    setTimeout(() => { s.suppress = false; }, 0);
  };

  const cls = useMemo(() => ["make-viewport", edges.back ? "can-back" : "", edges.fwd ? "can-fwd" : "", dragging ? "is-dragging" : ""].filter(Boolean).join(" "), [edges, dragging]);

  return (
    <section className="make-suggest" aria-labelledby="make-suggest-title">
      <h2 id="make-suggest-title" className="t-name">Or start from one of these</h2>
      <div className={cls}>
        <ul ref={row} className="make-cards" onScroll={fades} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {TEMPLATES.map((t, i) => (
            <li key={t.id}>
              <button
                type="button"
                className="make-card"
                data-id={t.id}
                style={{ ["--i" as string]: i }}
                aria-pressed={chosen === t.id}
                disabled={disabled}
                onClick={() => { if (!d.current.suppress) onPick(t); }}
              >
                <LivePuffArt who={t.look as LiveWho} size={60} floor />
                <span className="make-card-text">
                  <strong>{t.name}</strong>
                  <small>{t.title}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
