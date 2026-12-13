/**
 * The agents' browser in the window: who's browsing, the page's address, and the page itself, live. The live page is
 * a view of its own that the main process lays exactly over the place kept for it here, with the same corners. While
 * anything covers that place (a dialog, a menu), the live page steps away and its last picture shows instead.
 *
 * It's here while an agent browses (it opens by itself and closes when the agent's turn ends), or when the person opens
 * it from the sidebar. Stop ends the agent's browsing; the close button only puts the panel away.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { BrowserRect, BrowserState } from "@shared/ipc";
import { IconClose, IconUpRight } from "@/components/kit/house-icons";
import { Puff } from "@/components/kit/Puff";
import { cx } from "@/lib/cx";
import { lookSrc } from "@/lib/harness";

const bridge = () => window.brokerage.browser;
/** The panel's arrival, after which the live page takes its place. */
const SETTLE_MS = 260;

export function useBrowser(): BrowserState | null {
  const [state, setState] = useState<BrowserState | null>(null);
  useEffect(() => {
    let live = true;
    void bridge().state().then((s) => { if (live) setState(s); });
    const off = bridge().onState((s) => { if (live) setState(s); });
    return () => { live = false; off(); };
  }, []);
  return state;
}

function usePicture(): string | null {
  const [picture, setPicture] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void bridge().picture().then((p) => { if (live) setPicture(p); });
    const off = bridge().onPicture((p) => { if (live) setPicture(p); });
    return () => { live = false; off(); };
  }, []);
  return picture;
}

/** A globe, filled, its lines cut out of it: the house's way with a thing. */
export function IconWeb({ size = 20 }: { size?: number }) {
  // A mask's id in url(#…) wants plain characters.
  const id = `web-${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" />
        <g fill="none" stroke="#000" strokeWidth="1.7" strokeLinecap="round">
          <path d="M12 2.6C8.9 5.5 8.9 18.5 12 21.4M12 2.6C15.1 5.5 15.1 18.5 12 21.4" />
          <path d="M3.4 12H20.6" />
        </g>
      </mask>
      <circle cx="12" cy="12" r="9.6" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}

/** Whether anything sits over the page's place: looked at across the whole of it, clear of its corners. */
function covered(el: HTMLElement, r: DOMRect): boolean {
  if (r.width < 40 || r.height < 40) return true;
  const inset = 22;
  const xs = [r.left + inset, r.left + r.width / 2, r.right - inset];
  const ys = [r.top + inset, r.top + r.height / 3, r.top + (r.height * 2) / 3, r.bottom - inset];
  for (const x of xs) {
    for (const y of ys) {
      const hit = document.elementFromPoint(x, y);
      if (!hit || (hit !== el && !el.contains(hit))) return true;
    }
  }
  return false;
}

/** Tells the main process where the live page goes, whenever that changes, and that it can't show when it can't. */
function usePlacement(ref: RefObject<HTMLDivElement | null>, on: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    let frame = 0;
    let last = "";
    const report = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const rect: BrowserRect | null = covered(el, r) ? null : { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
      const key = JSON.stringify(rect);
      if (key === last) return;
      last = key;
      bridge().place(rect);
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(report); };
    const sizes = new ResizeObserver(soon);
    sizes.observe(el);
    // A dialog or a menu coming or going anywhere in the window.
    const dom = new MutationObserver(soon);
    dom.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "open", "data-open", "data-closing", "hidden"] });
    window.addEventListener("resize", soon);
    document.addEventListener("scroll", soon, true);
    // And now and then, for what moves without telling (a transition finishing).
    const tick = window.setInterval(soon, 400);
    soon();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      sizes.disconnect();
      dom.disconnect();
      window.removeEventListener("resize", soon);
      document.removeEventListener("scroll", soon, true);
      window.clearInterval(tick);
      bridge().place(null);
    };
  }, [ref, on]);
}

/** "https://www.example.com/news?id=1" as its site and the rest. */
function addressOf(url: string): { site: string; rest: string } {
  try {
    const u = new URL(url);
    return { site: u.host.replace(/^www\./, ""), rest: `${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}` };
  } catch {
    return { site: url, rest: "" };
  }
}

export function BrowserPanel({ state }: { state: BrowserState }) {
  const place = useRef<HTMLDivElement>(null);
  const picture = usePicture();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(true), SETTLE_MS);
    return () => window.clearTimeout(t);
  }, []);
  usePlacement(place, settled && !!state.url);
  const who = state.agent;
  const { site, rest } = state.url ? addressOf(state.url) : { site: "", rest: "" };
  return (
    <aside className="bw" aria-label="Browser">
      <div className="bw-head">
        {who?.look ? <img className={cx("bw-face", state.busy && "is-busy")} src={lookSrc(who.look)} alt="" width={26} height={26} draggable={false} /> : null}
        <h2 className="bw-title">{who ? `${who.name} is browsing` : "Browser"}</h2>
        {who ? <button type="button" className="pill pill-ink pill-sm" onClick={() => void bridge().stop()}>Stop</button> : null}
        <button type="button" className="bw-close" aria-label="Close the browser" title="Close" onClick={() => void bridge().close()}>
          <IconClose />
        </button>
      </div>
      {state.url ? (
        <div className="bw-where">
          {state.loading ? <span className="spin" aria-label="Loading" /> : null}
          <span className="bw-address" title={state.url}><b>{site}</b>{rest}</span>
          <button type="button" className="bw-out" aria-label="Open in your browser" title="Open in your browser" onClick={() => void bridge().openOutside()}>
            <IconUpRight />
          </button>
        </div>
      ) : null}
      <div className="bw-page" ref={place}>
        {state.url ? (
          picture ? <img className="bw-still" src={picture} alt="" draggable={false} /> : null
        ) : (
          <div className="bw-empty">
            <Puff who="scout" pose="research" size={120} />
            <p>When an agent looks something up on the web, you can watch it here.</p>
          </div>
        )}
      </div>
    </aside>
  );
}

/** The browser's row in the sidebar: opens and closes the panel, and wears the face of the agent browsing. */
export function BrowserPlace({ state }: { state: BrowserState | null }) {
  const open = !!state?.open;
  const who = state?.agent ?? null;
  return (
    <button type="button" className="place place-web" title="Browser" aria-label="Browser" aria-pressed={open} onClick={() => void (open ? bridge().close() : bridge().open())}>
      <IconWeb size={20} />
      <span>Browser</span>
      {who?.look ? <img className={cx("place-web-face", state?.busy && "is-busy")} src={lookSrc(who.look)} alt="" width={24} height={24} draggable={false} /> : null}
    </button>
  );
}
