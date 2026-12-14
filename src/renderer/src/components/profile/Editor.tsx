"use client";

import { useEffect, useState, type ReactNode } from "react";
import { FlipHorizontal2, Globe, RotateCcw, Shuffle } from "lucide-react";
import { IconCheck, IconClose, IconEdit, IconLock } from "@/components/kit/house-icons";
import { useBunker } from "@/components/providers/BunkerProvider";
import { usernameHints, usernameIssue, type Identity, type MyProfile, type PuffAvatar } from "@/lib/profile";
import { colors, moods as faces, patterns, presets, puffs } from "@/lib/profile-puffs";
import { Avatar, Cover, Pattern, ProfilePuff, tones } from "./Avatar";
import { Heading } from "./Common";

function Choice({ label, selected, pick, children, className }: {
  label: string; selected: boolean; pick: () => void; children: ReactNode; className: string;
}) {
  return <button type="button" className={"select-item " + className} title={label} aria-label={label} aria-pressed={selected} onClick={pick}>{children}</button>;
}

function Strip({ title, value, group, children }: { title: string; value: string; group: string; children: ReactNode }) {
  return <section className="choice-strip" aria-label={title}>
    <div className="hrow"><h2>{title}</h2><span>{value}</span></div><div className={"swatches " + group}>{children}</div>
  </section>;
}

export function Studio({ initial, back, confirm, busy, draft }: {
  initial: PuffAvatar | null; back: () => void; confirm: (avatar: PuffAvatar) => void; busy: boolean; draft: boolean;
}) {
  const [original] = useState(initial ?? presets[0]);
  const [a, set] = useState(original);
  const moods = [puffs[a.puff].pose, ...faces.slice(1)];
  function shuffle() {
    const random = (n: number) => Math.floor(Math.random() * n);
    set({ puff: random(puffs.length), mood: random(moods.length), color: random(colors.length), pattern: random(patterns.length), tilt: random(49) - 24, flip: Math.random() > 0.5 });
  }
  return <>
    <Heading title="Your Puff" back={back} action={<button type="button" className="pbtn strong" disabled={busy} onClick={() => confirm(a)}>{busy ? "Saving…" : draft ? "Use avatar" : "Save avatar"}</button>} />
    <Cover avatar={a} className="studio-frame">
      <div className="hero-kit">
        <button type="button" className="pbtn white small" aria-label="Shuffle avatar" onClick={shuffle}><Shuffle size={16}/>Shuffle</button>
        <button type="button" className="ibtn white" aria-label="Reset avatar" title="Reset avatar" onClick={() => set(original)}><RotateCcw size={16}/></button>
      </div>
    </Cover>
    <div className="palette">
      <Strip title="Puff presets" group="looks" value={puffs[a.puff].name}>
        {presets.map((v, i) => <Choice key={i} className="puff-choice" label={puffs[i].name} selected={a.puff === i} pick={() => set(v)}>
          <Avatar avatar={v} size={49} />
        </Choice>)}
      </Strip>
      <Strip title="Pose & mood" group="faces" value={moods[a.mood]}>
        {moods.map((label, mood) => <Choice key={mood} label={label} className="pose-choice" selected={a.mood === mood} pick={() => set({ ...a, mood })}>
          <ProfilePuff avatar={{ ...a, mood, tilt: 0, flip: false }} />
        </Choice>)}
      </Strip>
      <Strip title="Background" group="colors" value={colors[a.color][0]}>
        {colors.map(([label, hex, hi], color) => <Choice key={color} label={label} className="color-choice" selected={a.color === color} pick={() => set({ ...a, color })}>
          <span className="color-chip" style={{ background: `linear-gradient(145deg,${hi} -15%,${hex} 78%)` }}>{a.color === color && <IconCheck size={16}/>}</span>
        </Choice>)}
      </Strip>
      <Strip title="Pattern" group="pats" value={patterns[a.pattern]}>
        {patterns.map((label, pattern) => <Choice key={pattern} label={label} className="pattern-choice" selected={a.pattern === pattern} pick={() => set({ ...a, pattern })}>
          <span className="pat-opt" style={tones(a)}><Pattern pattern={pattern} small /></span>
        </Choice>)}
      </Strip>
      <div className="angle">
        <div className="row-title"><label htmlFor="tilt">Tilt</label><output htmlFor="tilt">{a.tilt}°</output></div>
        <input id="tilt" type="range" min={-24} max={24} value={a.tilt} onChange={(e) => set({ ...a, tilt: Number(e.target.value) })}/>
        <button className="ibtn" aria-label="Flip horizontally" aria-pressed={a.flip} onClick={() => set({ ...a, flip: !a.flip })}><FlipHorizontal2 size={18}/></button>
      </div>
    </div>
  </>;
}

function useAvailability(username: string, current: string) {
  const { api } = useBunker();
  const [check, setCheck] = useState<{ username: string; available: boolean | null } | null>(null);
  const issue = usernameIssue(username);
  useEffect(() => {
    if (issue || username === current) return;
    let active = true;
    const wait = setTimeout(() => {
      api<{ available: boolean }>("/api/profile/available?username=" + username).then(
        ({ available }) => { if (active) setCheck({ username, available }); },
        () => { if (active) setCheck({ username, available: null }); },
      );
    }, 300);
    return () => { active = false; clearTimeout(wait); };
  }, [api, username, current, issue]);

  if (issue) return issue;
  if (username === current) return "yours";
  if (check?.username !== username) return "checking";
  return check.available === null ? "unknown" : check.available ? "available" : "taken";
}

export function EditProfile({ profile, draft, set, back, save, studio, busy }: {
  profile: MyProfile; draft: Identity; set: (draft: Identity) => void; back: () => void; save: () => void; studio: () => void; busy: boolean;
}) {
  const { nickname, username, avatar } = draft;
  const state = useAvailability(username, profile.username);
  const update = (username: string) => set({ ...draft, username });
  const taken = state === "taken";
  const blocked = taken || state === "invalid" || state === "reserved";
  const bad = username.length > 0 && blocked;
  const ready = nickname.trim() && !blocked && !busy;
  return <>
    <Heading title={profile.nickname ? "Edit profile" : "Set up profile"} back={back}
      action={<button className="pbtn strong" type="submit" form="names" disabled={!ready}>{busy ? "Saving…" : "Save changes"}</button>} />
    <Cover avatar={avatar} edit={studio} className="edit-frame"/>
    <div className="edit-tools">
      <button className="pbtn small" onClick={studio}><IconEdit size={15}/>{avatar ? "Customize avatar" : "Choose avatar"}</button>
      {avatar && <button className="pbtn plain small" onClick={() => set({ ...draft, avatar: null })}>Remove</button>}
    </div>
    <form id="names" onSubmit={(e) => { e.preventDefault(); if (ready) save(); }}>
      <div className="form-group">
        <div className="hrow"><label className="form-name" htmlFor="nick">Nickname</label><span className="mini">{nickname.length}/24</span></div>
        <div className="profile-input"><input id="nick" required autoComplete="off" maxLength={24} dir="auto" placeholder="Your nickname" value={nickname} onChange={(e) => set({ ...draft, nickname: e.target.value })}/></div>
      </div>
      <div className="form-group">
        <label className="form-name" htmlFor="handle">Username</label>
        <div className="profile-input"><span>@</span><input id="handle" autoCapitalize="off" autoComplete="off" spellCheck={false} required maxLength={20} placeholder="username"
          value={username} aria-describedby="hint" aria-invalid={bad} onChange={(e) => update(e.target.value.replace(/^@/, "").toLowerCase())}/></div>
        <div id="hint" role="status" className={"hint" + (bad ? " bad" : state === "available" || state === "yours" ? " good" : "")}>
          {taken ? <><IconClose size={14}/>Username taken. <button className="suggest" type="button" onClick={() => update(username.slice(0, 17) + "_24")}>Try @{username.slice(0, 17)}_24</button></>
            : state === "invalid" || state === "reserved" ? usernameHints[state]
            : state === "checking" ? "Checking availability…" : state === "unknown" ? "We’ll check this username when you save." :
              <><IconCheck size={16}/>@{username} is {state}</>}
        </div>
      </div>
    </form>
    <div className="edit-privacy"><div className="flow">
      {profile.public ? <><Globe size={16}/>{username === profile.username ? "Anyone can see changes to your public profile." : "Changing your username will change your public link."}</>
        : <><IconLock size={16}/>Your profile stays private. In Send, other Chance users see only your avatar, nickname and @username.</>}
    </div></div>
  </>;
}
