"use client";

import Link from "next/link";
import { IconNext } from "@/components/kit/house-icons";
import { Wordmark } from "@/components/kit/Marks";
import type { PublicProfile } from "@/lib/profile";
import { ProfileBadges } from "./Achievements";
import { Cover } from "./Avatar";
import { VipBadge } from "./Vip";

function stat(n: number, usd = false) {
  const full = n.toLocaleString("en-US", { maximumFractionDigits: usd ? 2 : 0 });
  const short = n >= 1_000_000 ? n.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })
    : usd && n >= 1_000 ? Math.round(n).toLocaleString("en-US") : full;
  const unit = usd ? "$" : "";
  return <dd title={unit + full}>{unit + short}</dd>;
}

export function ProfileBio({ profile, edit, vip }: { profile: PublicProfile; edit?: () => void; vip?: () => void }) {
  const { level, nickname, username, stats } = profile;
  const Name = vip ? "h2" : "h1";
  const badge = <VipBadge level={level}/>;
  return <>
    <Cover avatar={profile.avatar} edit={edit} />
    <div className="nameblock">
      <div className="byline">
        <Name className="display-name" dir="auto">{nickname || "Your profile"}</Name>
        {level && vip ? <button className="level-cta" onClick={vip} aria-label={`VIP${level} · View levels`} title="View VIP levels">{badge}</button> : badge}
      </div>
      <p className="handle">@{username || "username"}</p>
    </div>
    <dl className="stats" aria-label="All-time activity">
      <div className="unit"><dt>Trades</dt>{stat(stats.trades)}</div>
      <div className="unit"><dt>Messages</dt>{stat(stats.messages)}</div>
      <div className="unit"><dt>Total volume</dt>{stat(stats.volume, true)}</div>
      <div className="unit"><dt>Agents owned</dt>{stat(stats.agents)}</div>
    </dl>
    {!level && vip && <button className="explore" onClick={vip}>Explore VIP levels<IconNext size={14}/></button>}
  </>;
}

export function Brand() {
  return <Link className="mark-top" href="/" aria-label="Chance, home"><Wordmark height={20} /></Link>;
}

export function PublicCard({ profile }: { profile: PublicProfile }) {
  return <article className="public-island" aria-label="Chance profile">
    <Brand />
    <div className="profile-public">
      <ProfileBio profile={profile}/>
      <ProfileBadges badges={profile.badges}/>
    </div>
  </article>;
}
