"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { StarMark } from "@/components/kit/ChanceMark";
import { IconNext } from "@/components/kit/house-icons";

const GLINTS = [[117, 3, 6, 10], [133, -17, 9, -8], [200, -6, 9, 16], [204, 13, 5, 20], [134, 69, 6, 6], [205, 59, 7, 7], [210, 54, 3, 13]];

function Scout() {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="gc-puff" src="/puffs/scout-gift.webp" alt="" width={540} height={540} draggable={false} />;
}

/** The same artwork fits the menu and the full offer. The landing has its own heading and no navigation arrow. */
export function GiftArt({ percent, hero = false }: { percent: number; hero?: boolean }) {
  return (
    <span className="gc-card">
      <span className="gc-bg" aria-hidden>
        <span className="gc-rays" /><span className="gc-round" /><span className="gc-edge" />
        <span className="gc-bank" /><span className="gc-satin" /><span className="gc-thread" /><span className="gc-ground" />
      </span>
      <span className="gc-label"><StarMark />Stars bonus{!hero && <IconNext />}</span>
      <span className="gc-plus"><span>{percent}%</span><i>extra</i></span>
      <span className="gc-sub">on your first top-up</span>
      <span className="gc-specks" aria-hidden>
        {GLINTS.map(([x, y, d, angle]) => (
          <i key={x} style={{ left: x / 2.12 + "%", top: y / .92 + "%", fontSize: d + "em", transform: `rotate(${angle}deg)` }}>
            <StarMark />
          </i>
        ))}
      </span>
      <Scout />
    </span>
  );
}

export function StarsOffer({ percent }: { percent: number }) {
  const href = "/agents/plans/bonus";
  if (usePathname() === href) return null;
  const title = `Stars bonus · ${percent}% extra Stars on your first top-up`;
  return (
    <Link href={href} className="stars-offer" aria-label={title} title={title}>
      <GiftArt percent={percent} />
      <span className="gc-compact" aria-hidden><Scout /><b>+{percent}%<StarMark /></b></span>
    </Link>
  );
}
