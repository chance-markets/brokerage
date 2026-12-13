/** Show the research browser's latest frame. All page scripts stay in the
 * isolated browser process. Closing the panel leaves the research running. */
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { BrowserState } from "@shared/ipc";
import { IconClose, IconUpRight } from "@/components/kit/house-icons";
import { Puff } from "@/components/kit/Puff";
import { cx } from "@/lib/cx";
import { lookSrc } from "@/lib/harness";

const bridge = () => window.brokerage.browser;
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

/** Match the viewport of the isolated tab to the panel. */
function usePlacement(ref: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sizes = new ResizeObserver(() => {
      const { width, height } = el.getBoundingClientRect();
      if (width && height) bridge().place({ x: 0, y: 0, width: Math.round(width), height: Math.round(height) });
    });
    sizes.observe(el);
    return () => {
      sizes.disconnect();
      bridge().place(null);
    };
  }, [ref]);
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
  usePlacement(place);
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
