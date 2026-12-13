import type { CSSProperties, ReactNode } from "react";
import { Steady } from "@/components/kit/motion";
import { Camera } from "lucide-react";
import { ChanceMark, StarMark } from "@/components/kit/ChanceMark";
import type { PuffAvatar } from "@/lib/profile";

import { colors, puffs } from "@/lib/profile-puffs";

export const tones = (a: PuffAvatar | null) => ({
  "--hue": a ? colors[a.color][1] : "#dde4f0", "--hi": a ? colors[a.color][2] : "#f4f6fb",
} as CSSProperties);

function Eye({ cx, mood }: { cx: number; mood: number }) {
  if (mood === 2 || mood === 4) return <path d={`M${cx - 6.1} ${mood === 2 ? 50 : 48}q6.1 ${mood === 2 ? -10 : 6.5} 12.2 0`} fill="none" stroke="#101016" strokeWidth="2.85" strokeLinecap="round" />;
  return <><ellipse cx={cx} cy="48.7" rx="6.3" ry="9.7" fill="#121216"/><ellipse cx={cx + 1.6} cy="44.6" rx="1.85" ry="2.27" fill="#fff"/></>;
}

function Face({ box, mood }: { box: number[]; mood: number }) {
  return (
    <svg className="art-face" aria-hidden viewBox="0 0 100 94" style={{ left: box[0] + "%", top: box[1] + "%", width: box[2] + "%", height: box[3] + "%" }}>
      <g fill="#ff93ac" opacity=".92"><ellipse cx="29" cy="62.4" rx="4.1" ry="3.2"/><ellipse cx="71.7" cy="62.4" rx="4.1" ry="3.2"/></g>
      <Eye cx={31.3} mood={mood === 6 ? 2 : mood} />
      <Eye cx={69.6} mood={mood === 3 || mood === 6 ? 2 : mood} />
      {mood === 2 || mood === 7 ? <>
        <path d="M41.3 55.8Q50.3 56.8 59.3 55.8Q58.4 66.3 50.3 66.3Q42.1 66.3 41.3 55.8Z" fill="#101016"/>
        <path d="M44.7 62.7Q50.3 60.2 55.9 62.7Q50.3 68.7 44.7 62.7Z" fill="#ff8fa3"/>
      </> : mood === 5 ? <ellipse cx="50.3" cy="60" rx="3.3" ry="4.3" fill="#101016"/> :
        <path d="M40.5 57.4Q50.3 65 60.1 57.4" fill="none" stroke="#101016" strokeWidth="2.45" strokeLinecap="round"/>}
    </svg>
  );
}

export function ProfilePuff({ avatar, className = "" }: { avatar: PuffAvatar | null; className?: string }) {
  const base = avatar && puffs[avatar.puff];
  const pose = avatar?.mood === 0 && base?.image;
  const name = !base ? "blank-tada" : pose || "plate-" + base.body + "-idle";
  return (
    <span className={"art-puff " + className} aria-hidden style={{ "--tilt": (avatar?.tilt ?? 0) + "deg", "--flip": avatar?.flip ? -1 : 1 } as CSSProperties}>
      <img src={"/puffs/" + name + ".webp"} alt="" draggable={false} />
      {base && !pose ? <Face box={base.box} mood={avatar?.mood || base.face || 1} /> : null}
    </span>
  );
}

const stars = [[9,20,12,.65],[21,52,24,.92],[31,22,10,.53],[10,76,6,.45],[36,82,8,.5],[64,17,7,.6],[73,35,22,.95],[91,23,9,.5],[82,73,14,.67],[67,80,6,.54],[15,38,5,.49],[86,49,4,.65],[25,83,4,.78],[54,19,6,.5],[6,52,4,.65]];
const smallStars = [[19,31,20,.89],[79,66,14,.85],[58,18,8,.6],[30,82,7,.85]];

export function Pattern({ pattern, small }: { pattern: number; small?: boolean }) {
  return (
    <span className={"paper pat-" + pattern + (small ? " tiny-pattern" : "")} aria-hidden>
      {pattern === 0 && (small ? smallStars : stars).map(([x,y,d,opacity], i) => (
        <span key={i} className="spark" style={{ left: x + "%", top: y + "%", "--d": d, opacity, transform: `translate(-50%,-50%) rotate(${i % 2 ? 10 : -8}deg)` } as CSSProperties}>
          <StarMark />
        </span>
      ))}
    </span>
  );
}

export function Avatar({ avatar, size = 36 }: { avatar: PuffAvatar | null; size?: number }) {
  return (
    <span role="img" aria-label={(avatar ? puffs[avatar.puff].name : "Default") + " Puff"} className={"portrait" + (avatar ? "" : " unpicked")} style={{ "--s": size + "px", ...tones(avatar) } as CSSProperties}>
      <Pattern pattern={avatar?.pattern ?? 5} small />
      <ProfilePuff avatar={avatar} />
    </span>
  );
}

export function Cover({ avatar, edit, className = "", children }: { avatar: PuffAvatar | null; edit?: () => void; className?: string; children?: ReactNode }) {
  return (
    <Steady name="profile-cover">
    <div className={"art-frame " + className} style={tones(avatar)}>
      <Pattern pattern={avatar?.pattern ?? 5} />
      <div className="ch-floor" />
      <ProfilePuff avatar={avatar} />
      {edit && <button type="button" className="hero-click" aria-label="Change avatar" onClick={edit}><span className="quick"><Camera size={17} /></span></button>}
      {children}
    </div>
    </Steady>
  );
}

export function Tickets({ single }: { single?: number }) {
  return (
    <span className={"tickets" + (single === undefined ? "" : " oneslip")} aria-hidden>
      {(single === undefined ? [0,1,2] : [single]).map((i) => <span className={"ticket ticket-" + i} key={i}><ChanceMark size={25} /><i /></span>)}
    </span>
  );
}
