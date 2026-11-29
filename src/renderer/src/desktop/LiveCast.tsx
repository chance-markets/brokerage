/**
 * Star Puffs that watch you: the cast standing together, each face following the pointer, leaning after it, now and
 * then a hop. Brokerage's own live faces (kit/live). Still for anyone who asks the system for less motion.
 */
import { useEffect, useRef } from "react";
import { LivePuffArt } from "@/components/kit/LivePuffArt";
import { LivePuff, onFrame, pointer, pointerFresh, rand, type LiveWho } from "@/components/kit/live";

export function LiveCast({ who, size, mood }: { who: LiveWho[]; size: number; mood?: "idle" | "listen" | "happy" | "think" }) {
  const wrap = useRef<HTMLDivElement>(null);
  const puffs = useRef<LivePuff[]>([]);

  useEffect(() => {
    const root = wrap.current;
    if (!root) return;
    puffs.current = [...root.querySelectorAll<HTMLElement>(".lp")].map((el, i) => new LivePuff(el, who[i]));
    let nextHop = performance.now() + rand(1800, 4200);
    return onFrame((t, dt) => {
      const target = pointerFresh(6_000) ? { x: pointer.x, y: pointer.y } : null;
      for (const p of puffs.current) p.step(dt, target, 0.8);
      if (t > nextHop && puffs.current.length) {
        puffs.current[Math.floor(Math.random() * puffs.current.length)].hop(rand(90, 160));
        nextHop = t + rand(2600, 6200);
      }
    });
  }, [who]);

  useEffect(() => { for (const p of puffs.current) p.set(mood ?? "idle"); }, [mood]);

  return (
    <div className="cast" ref={wrap} aria-hidden>
      {who.map((w, i) => <LivePuffArt key={`${w}-${i}`} who={w} size={size} floor />)}
    </div>
  );
}
