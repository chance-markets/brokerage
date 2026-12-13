"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ChanceMark, StarMark } from "@/components/kit/ChanceMark";
import { useProfile } from "./ProfileProvider";
import { IconCheck, IconEye } from "@/components/kit/house-icons";
import { invitePath, type Invitation, type MyProfile, type PuffAvatar } from "@/lib/profile";
import { colors, presets } from "@/lib/profile-puffs";
import { Avatar, ProfilePuff, Tickets } from "./Avatar";
import { CopyLink, Heading, Summary } from "./Common";
import { Brand } from "./PublicCard";

export function leftLabel(profile: MyProfile) {
  const left = profile.invites.filter((i) => !i.used).length;
  return left + (left === 1 ? " invite left" : " invites left");
}

export function Invitations({ profile, back, preview }: { profile: MyProfile; back: () => void; preview: (i: number) => void }) {
  const { siteOrigin } = useProfile();
  return <>
    <Heading title="Invite friends" back={back} action={<span className="tag">{leftLabel(profile)}</span>} />
    <div className="gang"><img alt="" src="/puffs/groups-together.webp" /></div>
    <p className="lede">Share a link with a friend. Each invite works once.</p>
    <div className="slips">
      {profile.invites.map(({ code, used }, i) => <div key={code} className={"slip" + (used ? " used" : "")}>
        <Tickets single={i} />
        <Summary title={"Invite " + (i + 1)} detail={used ? "Accepted" : new URL(siteOrigin).host + invitePath(code)}/>
        <div className="slipbuttons">
          <button className="ibtn plain" aria-label={"Preview invite " + (i + 1)} onClick={() => preview(i)}><IconEye size={19}/></button>
          {used ? <span className="tag" aria-label="Used"><IconCheck size={16}/>Used</span> : <CopyLink path={invitePath(code)} name={"invite " + (i + 1)} className="small slipcopy"/>}
        </div>
      </div>)}
    </div>
    <div className="reveal">
      <Avatar avatar={profile.avatar} size={43}/>
      <Summary title="What your friends see" detail={profile.nickname || profile.avatar ? "The invite shows only your nickname and avatar." : "A welcome from a friend, without any account details."} />
    </div>
  </>;
}

const confetti = [[3,58,22,-18,0],[12,21,10,26,4],[25,4,18,24,1],[72,10,12,42,1],[94,31,24,12,3],[88,70,13,-8,2],[5,84,7,9,5],[84,3,7,-4,4],[32,24,6,6,3],[68,82,6,25,2],[14,45,6,27,5],[76,37,8,-14,0]];
function Letter({ avatar }: { avatar: PuffAvatar | null }) {
  return <div className="letter" aria-hidden>
    <span className="confetti">{confetti.map(([x, y, d, angle, hue], i) =>
      <i key={i} style={{ left: x + "%", top: y + "%", color: hue ? colors[hue][1] : "#8377f3", rotate: angle + "deg" }}>
        {i % 3 === 1 ? <b style={{ width: d * .47, height: d }}/> : <StarMark size={d}/>}
      </i>)}</span>
    <div className="mail">
      <span className="top-flap"/><span className="insert"/>
      <ProfilePuff avatar={avatar} className="peeking"/>
      <div className="paper-front"><div className="fold-l"/><div className="fold-r"/><div className="front-flap"/></div>
      <span className="seal"><ChanceMark size={31}/></span>
    </div>
  </div>;
}

export function Welcome({ invite, accepted, accept, preview, login, busy, error }: {
  invite: Invitation; accepted?: boolean; accept?: () => void; preview?: boolean; login?: () => void; busy?: boolean; error?: string | null;
}) {
  const used = invite.used;
  return <div className="invite-landing">
    <Brand />
    <div className="arrival">
      {accepted ? <img className="new-gang" src="/puffs/groups-together.webp" alt="" /> :
        used ? <div className="just-puff"><ProfilePuff avatar={presets[6]}/></div> : <Letter avatar={invite.avatar}/>}
      <h1>{accepted ? "Welcome to Chance" : used ? "This invite was used" : <><bdi>{invite.nickname || "A friend"}</bdi> invited you{invite.nickname.length > 11 ? " " : <br/>}to Chance</>}</h1>
      <p>{accepted ? "Your account is ready. Make it yours with a Puff." : used ? "Ask your friend for a fresh invite." : "Meet your AI agents and trade together."}</p>
      {error && <div className="form-error" role="alert">{error}</div>}
      {preview || (accept && !accepted && !used) ?
        <button className="pbtn strong large" disabled={busy || preview} onClick={accept}>{busy ? "Joining…" : used ? "Invite used" : "Accept invite"}<ArrowRight size={19}/></button>
        : <Link className="pbtn strong large" href={accepted ? "/profile" : "/"}>Open Chance<ArrowRight size={19}/></Link>}
      {!accepted && !used && (login || preview) && <button className="signin-note" disabled={preview} onClick={login}>Already on Chance? <strong>Sign in</strong></button>}
    </div>
  </div>;
}
