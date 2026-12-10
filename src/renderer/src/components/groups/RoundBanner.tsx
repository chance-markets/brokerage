"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clock, groupHref } from "@/lib/groups";
import { useLiveRounds, useNow } from "./useGroups";

/**
 * A group's round while it's open and you haven't posted in it: one slim line over the page, gone the moment you have
 * or the two minutes are up, and never on that group's own page (it has its own clock there). Only for people in
 * groups: everyone else never sees it.
 */
export function RoundBanner({ on }: { on: boolean }) {
  const live = useLiveRounds(on);
  const path = usePathname() ?? "";
  // Groups itself lists the round with its clock, and the group's page has its own: the banner is for everywhere else.
  const waiting = path === "/groups" ? [] : live.filter((r) => !r.called && !path.startsWith(groupHref(r.group)));
  const now = useNow(waiting.length > 0);
  const r = waiting.find((x) => x.endsAt > now);
  if (!r) return null;
  return (
    <Link href={groupHref(r.group)} className="g-banner" role="status">
      <span className="g-banner-text">Time to take a Chance in {r.name}</span>
      <span className="g-banner-clock">{clock(r.endsAt - now)} left</span>
      <span className="g-banner-go">Post your call</span>
    </Link>
  );
}
