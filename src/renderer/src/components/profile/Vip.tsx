"use client";

import { ScreenSwap } from "@/components/kit/motion";
import { startTransition, useState } from "react";
import { IconBack, IconCheck, IconLock } from "@/components/kit/house-icons";
import { StarMark } from "@/components/kit/ChanceMark";
import { Dialog } from "@/components/kit/Dialog";
import { profileRanks as levels, rankStyle as palette } from "@/lib/profile-ranks";
import type { MyProfile } from "@/lib/profile";
import { ProfilePuff } from "./Avatar";
import { Heading } from "./Common";

export function Medal({ level }: { level: number }) {
  return level ? <img className="medal" alt="" draggable={false} src={"/vip/vip" + level + ".svg"} /> : null;
}

export function VipBadge({ level }: { level: number }) {
  return level ? <span className={"rankmark r" + level + (level >= 8 ? " prestige" : "")} style={palette(level)}>
    <Medal level={level} /><strong>VIP{level}</strong>
  </span> : null;
}

export function VipLevels({ profile, back }: { profile: MyProfile; back: () => void }) {
  const { level, progress } = profile;
  const [picked, setPicked] = useState<number | null>(null);
  const [info, setInfo] = useState(false);
  const n = picked ?? level;
  const mine = n === level;
  const select = (value: number) => startTransition(() => setPicked(value === level ? null : value));
  const close = () => setInfo(false);
  return (
    <>
      <Heading title="VIP levels" back={back} action={<button className="pbtn small" onClick={() => setInfo(true)}>How it works</button>} />
      <ScreenSwap key={n}>
      <div className={"vip-card" + (n >= 8 ? " is-high" : "")} style={palette(n)} aria-live="polite">
        <div className="vip-intro">
          <div>
            <p>{mine ? "Your lifetime level" : "Level preview"}</p>
            <div className="vip-title">{n ? "VIP" + n : "Standard"}</div>
            <p className="material">{n ? levels[n][0] : "No badge yet"}</p>
          </div>
          <div className="metal-art">
            <span>{n ? <Medal level={n} /> : <ProfilePuff avatar={null} />}</span>
            {[13, 9, 5].map((size) => <span className="ico" key={size}><StarMark size={size} /></span>)}
          </div>
        </div>
        {mine ? <div className="level-meter">
          <div className="sum-line"><span>{level === 10 ? "Highest level" : "Progress to VIP" + (level + 1)}</span><strong>{progress}%</strong></div>
          <div className="level-track" role="progressbar" aria-label="VIP progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: progress + "%" }} />
          </div>
        </div> : <div className="criteria">
          <button className="preview-action" onClick={() => select(level)}><IconBack size={15}/>Back to my level</button>
        </div>}
      </div>
      </ScreenSwap>
      <div className="levels">
        <div className="hrow"><h2 className="subheading">All levels</h2><span className="mini">Select a badge</span></div>
        <div className="tier-grid">
          {levels.slice(1).map(([name], i) => {
            const j = i + 1;
            return <button className={"tier-btn" + (j >= 8 ? " jewel" : "")} key={j} aria-label={`VIP${j} · ${name}${level === j ? " · Current level" : ""}`}
              aria-pressed={n === j} style={palette(j)} onClick={() => select(j)}>
              <Medal level={j}/><span>VIP{j}</span>{level === j && <span className="you"><IconCheck size={11}/></span>}
            </button>;
          })}
        </div>
      </div>
      <div className="example-line">
        <span className="txt-sm">{mine ? "On your profile" : "Badge preview"}</span>
        {n ? <div className="on-profile"><strong dir="auto" className="cut">{profile.nickname || "Your profile"}</strong><VipBadge level={n}/></div> : <span className="tag">No badge</span>}
      </div>
      <div className="rank-note"><IconLock size={15}/>Only you can see your progress.</div>
      <Dialog open={info} onClose={close} title="How VIP works" line="Spot, Perps and Predictions trades count toward VIP. Buys and sells count separately. Buying Stars also builds progress. Your level never expires. A public profile shows your badge. Only you can see your progress.">
        <button className="pill pill-ink pill-lg" onClick={close}>Got it</button>
      </Dialog>
    </>
  );
}
