"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LogOut, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Avatar } from "@/components/profile/Avatar";
import { useProfile } from "@/components/profile/ProfileProvider";
import { Medal } from "@/components/profile/Vip";
import { IconDesk } from "@/components/kit/house-icons";
import { ChanceMark, StarMark } from "@/components/kit/ChanceMark";
import { useCredits } from "@/components/harness/Credits";
import { Wordmark } from "@/components/kit/Marks";
import { lookSrc, starCount, type CreditsView } from "@/lib/harness";

const TEAM_FACES = ["chief", "scout", "trader"] as const;
const PLANS = "/agents/plans";

export function useSidebar(stars: boolean) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("chance:collapse-menu") === "1"); } catch { /* Optional preference. */ }
  }, []);
  const toggle = () => {
    setCollapsed(!collapsed);
    try { localStorage.setItem("chance:collapse-menu", collapsed ? "0" : "1"); } catch { /* Keep it for this session. */ }
  };
  const { credits } = useCredits({ quiet: true, enabled: stars });
  return { collapsed, toggle, credits };
}

export function SideHeader({ collapsed, toggle, home = "/" }: { collapsed: boolean; toggle: () => void; home?: string }) {
  const action = collapsed ? "Expand menu" : "Collapse menu";
  return (
    <div className="side-header">
      <Link href={home} className="side-brand" aria-label="Chance, home">
        <Wordmark height={20} />
        <ChanceMark className="side-symbol" size={30} />
      </Link>
      <button type="button" className="icon-btn side-collapse" aria-expanded={!collapsed} aria-label={action} title={action} onClick={toggle}>
        {collapsed ? <PanelLeftOpen size={18}/> : <PanelLeftClose size={18}/>}
      </button>
    </div>
  );
}

export function PhoneAvatar() {
  const { profile } = useProfile();
  return <Link href="/profile" className="chance-profile side-phone-me" aria-label="Open profile"><Avatar avatar={profile?.avatar ?? null} size={34} /></Link>;
}

export function AccountBadge({ signOut, close }: { signOut: () => void; close?: () => void }) {
  const { profile } = useProfile();
  const here = usePathname() === "/profile";
  const name = profile?.nickname || "Your profile";
  const username = "@" + (profile?.username || "username");
  return <div className="chance-profile">
    <div className="account">
      <Link href="/profile" className="identity" aria-current={here ? "page" : undefined} onClick={close} aria-label={`Open profile · ${name} ${username}`} title={`${name} ${username}`}>
        <Avatar avatar={profile?.avatar ?? null}/>
        <span className="summary">
          <span className="my-name"><span className="txt-main cut" dir="auto">{name}</span><Medal level={profile?.level ?? 0}/></span>
          <span className="mini cut">{username}</span>
        </span>
      </Link>
      <button type="button" className="ibtn plain" title="Sign out" aria-label="Sign out" onClick={() => { close?.(); signOut(); }}><LogOut size={17}/></button>
    </div>
  </div>;
}

/** Stars, with how many are left after it: the way to Plans and usage. Read when shown, and when the tab comes back. */
export function StarsPlace({ on, credits }: { on: boolean; credits: CreditsView | null }) {
  return (
    <Link href={PLANS} title="Stars" aria-label="Stars" className="place place-stars" aria-current={on ? "page" : undefined}>
      <StarMark size={20} />
      <span>Stars</span>
      <span className="place-count">{credits ? starCount(credits.stars) : null}</span>
    </Link>
  );
}

/** Agents, right under Home and set apart: in full ink, with the team's faces after it (they lift in turn on hover). */
export function AgentsPlace({ href, on }: { href: string; on: boolean }) {
  return (
    <Link href={href} title="Agents" aria-label="Agents" className="place place-agents" aria-current={on ? "page" : undefined}>
      <IconDesk size={20} />
      <span>Agents</span>
      <span className="place-team" aria-hidden>
        {TEAM_FACES.map((f) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={f} src={lookSrc(f)} alt="" width={24} height={24} />
        ))}
      </span>
    </Link>
  );
}
