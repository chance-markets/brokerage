"use client";

import { useEffect, useState } from "react";
import { IconLock } from "@/components/kit/house-icons";
import { useBunker } from "@/components/providers/BunkerProvider";

// Original Chance Terminal artwork, served locally so the inventory never hits a third-party CDN.
const kinds = [
  ["diamond", "Diamond"], ["gold", "Gold"], ["silver", "Silver"], ["bronze", "Bronze"],
  ["polymarket", "Polymarket"], ["creator", "Creator"], ["opinionlabs", "Opinion"],
  ["cookiedao", "CookieDAO"], ["moonpay", "MoonPay"],
] as const;

type Box = { type: string; count: number };

/** Mounted only on the owner's profile. Keep the inventory out of shared profile state and previews. */
export function TerminalBoxes() {
  const { api } = useBunker();
  const [boxes, setBoxes] = useState<Box[]>([]);
  useEffect(() => {
    let active = true;
    void api<{ boxes: Box[] }>("/api/profile/terminal-boxes").then(
      (data) => { if (active) setBoxes(data.boxes); },
      () => { /* An unavailable archive shouldn't block the profile. */ },
    );
    return () => { active = false; };
  }, [api]);

  const total = boxes.reduce((n, box) => n + box.count, 0);
  if (!total) return null;
  return (
    <section className="terminal-boxes ph-no-capture" aria-labelledby="terminal-boxes-title">
      <div className="hrow section-label">
        <div>
          <h2 className="subheading" id="terminal-boxes-title">Chance Terminal Boxes</h2>
          <p>{total.toLocaleString("en-US")} {total === 1 ? "box" : "boxes"} across all weeks</p>
        </div>
        <span className="tag"><IconLock size={14} />Only you</span>
      </div>
      <ul>
        {kinds.map(([type, name]) => {
          const count = boxes.find(b => b.type === type)?.count;
          if (!count) return null;
          return (
            <li key={type}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/marks/terminal-boxes/${type}.webp`} width={56} height={56} alt="" draggable={false} />
              <span>{name}<strong>{count.toLocaleString("en-US")}</strong></span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
