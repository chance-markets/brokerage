/**
 * Star Puffs that watch you: the cast standing together, each face following the pointer, leaning after it, now and
 * then a hop. Brokerage's own live faces (kit/live). Still for anyone who asks the system for less motion.
 * A screen can cue them through `cue`: glance at a point for a moment (while the pointer rests), or cheer.
 */
import { useEffect, useRef, type MutableRefObject } from "react";
import { LivePuffArt } from "@/components/kit/LivePuffArt";
import { LivePuff, onFrame, pointer, pointerFresh, rand, type LiveWho, type Point } from "@/components/kit/live";

export interface CastCue {
  /** Look at a point on the page for a moment, unless the pointer is moving about. */
  glance(at: Point, ms?: number): void;
  /** One of them, happy, hops. */
  cheer(): void;
}

export function LiveCast({ who, size, mood, cue }: { who: LiveWho[]; size: number; mood?: "idle" | "listen" | "happy" | "think"; cue?: MutableRefObject<CastCue | null> }) {
  const wrap = useRef<HTMLDivElement>(null);
  const puffs = useRef<LivePuff[]>([]);

  useEffect(() => {
    const root = wrap.current;
    if (!root) return;
    puffs.current = [...root.querySelectorAll<HTMLElement>(".lp")].map((el, i) => new LivePuff(el, who[i]));
    let nextHop = performance.now() + rand(1800, 4200);
    let glance: { at: Point; until: number } | null = null;
    if (cue) {
      cue.current = {
        glance: (at, ms = 1600) => { glance = { at, until: performance.now() + ms }; },
        cheer: () => {
          const p = puffs.current[Math.floor(Math.random() * puffs.current.length)];
          p?.pulse("happy", "open", 650);
          p?.hop(150);
        },
      };
    }
    const stop = onFrame((t, dt) => {
      const target = pointerFresh(6_000) ? { x: pointer.x, y: pointer.y } : glance && t < glance.until ? glance.at : null;
      for (const p of puffs.current) p.step(dt, target, 0.8);
      if (t > nextHop && puffs.current.length) {
        puffs.current[Math.floor(Math.random() * puffs.current.length)].hop(rand(90, 160));
        nextHop = t + rand(2600, 6200);
      }
    });
    return () => {
      stop();
      if (cue) cue.current = null;
    };
  }, [who, cue]);

  useEffect(() => { for (const p of puffs.current) p.set(mood ?? "idle"); }, [mood]);

  return (
    <div className="cast" ref={wrap} aria-hidden>
      {who.map((w, i) => <LivePuffArt key={`${w}-${i}`} who={w} size={size} floor />)}
    </div>
  );
}
