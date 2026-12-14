"use client";

import { useState } from "react";
import { Pin, PinOff } from "lucide-react";
import { Dialog } from "@/components/kit/Dialog";
import { StarMark } from "@/components/kit/ChanceMark";
import { IconCheck, IconLock, IconNext } from "@/components/kit/house-icons";
import { useToast } from "@/components/providers/ToastProvider";
import { achievements, badgeLabel, badgeLimit, badgeProgress, goalLabel, rankName, type Achievement, type Badge, type BadgeId } from "@/lib/achievements";
import type { MyProfile } from "@/lib/profile";
import { rankStyle } from "@/lib/profile-ranks";
import { BadgeArt } from "./BadgeArt";
import { Heading, Summary } from "./Common";
import { useProfile } from "./ProfileProvider";

const count = (n: number) => n.toLocaleString("en-US");
const earned = (items: Achievement[]) => items.filter((item) => item.rank).length + " of " + items.length;

function MedalFan() {
  return <span className="medal-fan" aria-hidden="true">
    <BadgeArt id="explorer" rank={3}/><BadgeArt id="voice" rank={6}/><BadgeArt id="collector" rank={7}/>
    <StarMark size={14}/><StarMark size={9}/>
  </span>;
}

function PinDisplay({ badges, inspect }: { badges: Badge[]; inspect: (id: BadgeId) => void }) {
  return <div className="pin-display">
    {badges.map((badge) => <button key={badge.id} style={rankStyle(badge.rank)}
      onClick={() => inspect(badge.id)} aria-label={badgeLabel(badge)} aria-haspopup="dialog">
      <BadgeArt {...badge}/>{achievements[badge.id].name}<span>{rankName(badge.rank)}</span>
    </button>)}
  </div>;
}

function useBadgeDialog() {
  const [picked, setPicked] = useState<BadgeId | null>(null);
  const [open, setOpen] = useState(false);
  function pick(id: BadgeId) {
    setPicked(id);
    setOpen(true);
  }
  return { picked, pick, open, close: () => setOpen(false) };
}

/** Public profiles and the owner's public preview receive only the pinned badges. */
export function ProfileBadges({ badges = [], items, showAll }: {
  badges?: Badge[]; items?: Achievement[]; showAll?: () => void;
}) {
  const { picked, pick, open, close } = useBadgeDialog();
  const item = items?.find((item) => item.id === picked);
  const selected = badges.find((badge) => badge.id === picked);
  if (!badges.length && !showAll) return null;
  return <section className="profile-badges" aria-label="Badges">
    <div className="hrow section-label">
      <h2 className="subheading">Badges</h2>
      {showAll && <button className="preview-action achievements-link" onClick={showAll}>All achievements<IconNext size={14}/></button>}
    </div>
    {badges.length ? <PinDisplay badges={badges} inspect={pick}/> :
      items && <button className="invite-row empty-pins" onClick={showAll}>
        <MedalFan/>
        <Summary title={earned(items) + " badges earned"} detail={`Pin up to ${badgeLimit} to show them here.`}/>
      </button>}
    {item ? <BadgeDetails key={item.id} item={item} pins={badges} open={open} close={close}/> :
      selected && <Dialog open={open} onClose={close} title={achievements[selected.id].name}
      className="badge-dialog chance-profile" line={achievements[selected.id].detail}>
      <BadgeStage badge={selected}/>
    </Dialog>}
  </section>;
}

function BadgeStage({ badge, preview }: { badge: Badge; preview?: boolean }) {
  return <div className="badge-stage" style={rankStyle(badge.rank)} aria-live="polite">
    <BadgeArt {...badge}/>
    <span>{rankName(badge.rank)}{preview && " preview"}</span>
  </div>;
}

function progressLabel(item: Achievement) {
  const next = achievements[item.id].goals[item.rank];
  return next ? badgeProgress(item) + "% to " + rankName(item.rank + 1) : "Highest rank";
}

function Progress({ item }: { item: Achievement }) {
  const progress = badgeProgress(item);
  return <span className="level-track" role="progressbar" aria-label={achievements[item.id].name + " progress"}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-valuetext={progressLabel(item)}>
    <span style={{ width: progress + "%" }}/>
  </span>;
}

function BadgeDetails({ item, pins, open, close }: {
  item: Achievement; pins: Badge[]; open: boolean; close: () => void;
}) {
  const { profile, save } = useProfile();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<number | null>(null);
  const { id, rank, value } = item;
  const { name, detail, goals } = achievements[id];
  const next = goals[rank];
  const picked = preview ?? (rank || 1);
  const pinned = pins.some((pin) => pin.id === id);
  const replace = !pinned && pins.length === badgeLimit;

  function dismiss() {
    setError("");
    setPreview(null);
    setSaving(false);
    close();
  }

  async function update(replaceId?: BadgeId) {
    if (saving) return;
    const ids = pins.map((pin) => pin.id);
    const selection = pinned ? ids.filter((key) => key !== id)
      : replaceId ? ids.map((key) => key === replaceId ? id : key) : [...ids, id];
    setError("");
    setSaving(true);
    try {
      await save({ pinned: selection });
      toast({ title: pinned ? name + " unpinned" : name + " pinned to your profile" });
      dismiss();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save your badges. Try again.");
      setSaving(false);
    }
  }

  return <Dialog open={open} onClose={() => { if (!saving) dismiss(); }} title={name} line={detail} className="badge-dialog chance-profile">
    <BadgeStage badge={{ id, rank: picked }} preview={picked !== rank}/>
    <div className="badge-progress" style={rankStyle(rank || 1)}>
      <div className="hrow">
        <span>{next ? count(value) + " / " : ""}{goalLabel(id, next ?? value)}</span>
        <strong>{progressLabel(item)}</strong>
      </div>
      <Progress item={item}/>
    </div>
    <div>
      <div className="hrow"><h3 className="txt-main">Ranks</h3><span className="mini">Select to preview</span></div>
      <div className={"badge-ranks" + (goals.length > 3 ? " full-path" : "")}>
        {goals.map((goal, i) => <button key={goal} aria-pressed={picked === i + 1} onClick={() => setPreview(i + 1)}
          aria-label={`${rankName(i + 1)} · ${goalLabel(id, goal)}${rank > i ? " · Earned" : ""}`}>
          <BadgeArt id={id} rank={i + 1}/>
          <span>{rankName(i + 1)}<small>{rank > i && <IconCheck size={12}/>}{count(goal)}</small></span>
        </button>)}
      </div>
    </div>
    {!rank ? <div className="badge-locked"><IconLock size={16}/>Earn {rankName(1)} to pin this badge.</div>
      : <div className="pin-actions">
        {replace ? <>
          <span className="txt-main">Choose a badge to replace with {name}</span>
          <div className="badge-ranks">
            {pins.map((pin) => <button key={pin.id} disabled={saving} onClick={() => void update(pin.id)}
              aria-label={"Replace " + achievements[pin.id].name + " with " + name}>
              <BadgeArt {...pin}/>{achievements[pin.id].name}
            </button>)}
          </div>
        </> : <button className="pbtn strong large" disabled={saving} onClick={() => void update()}>
          {pinned ? <PinOff size={17}/> : <Pin size={17}/>}
          {saving ? "Saving…" : pinned ? "Unpin from profile" : "Pin " + rankName(rank) + " to profile"}
        </button>}
        <span className="mini">{profile?.public ? "Anyone can see your pinned badges and their ranks." : "Only you can see your pinned badges and their ranks."}</span>
      </div>}
    {error && <p className="form-error" role="alert">{error}</p>}
  </Dialog>;
}

export function Achievements({ profile, back, setup }: {
  profile: MyProfile; back: () => void; setup: () => void;
}) {
  const { error, reload } = useProfile();
  const items = profile.achievements;
  const pins = profile.badges ?? [];
  const { picked, pick, open, close } = useBadgeDialog();
  const [info, setInfo] = useState(false);
  const selected = items.find((item) => item.id === picked);
  return <>
    <Heading title="Achievements" back={back} action={<button className="pbtn small" onClick={() => setInfo(true)}>How it works</button>}/>
    <div className="pin-case">
      {pins.length ? <>
        <div className="hrow"><h2>On your profile</h2><span>{pins.length} of {badgeLimit} pinned</span></div>
        <PinDisplay badges={pins} inspect={pick}/>
      </> : <div className="hrow">
        {items.some((item) => item.rank)
          ? <div><h2>Pin your favorites</h2><p>Choose up to {badgeLimit} earned badges to show on your profile.</p></div>
          : <div><h2>Earn your first badge</h2><p>Add a nickname or Puff to earn Signature.</p>
            <button className="pbtn small" onClick={setup}>Set up profile</button></div>}
        <MedalFan/>
      </div>}
    </div>
    <div className="hrow collection-heading">
      <h2 className="subheading">Your collection</h2><span className="mini">{earned(items)} earned</span>
    </div>
    {(profile.pending || error) && <p className="pending" role="status">Showing the last available stats. <button onClick={reload}>Refresh</button></p>}
    <div className="badge-grid">
      {items.map((item) => {
        const { id, rank } = item;
        const pinned = pins.some((pin) => pin.id === id);
        const label = rank ? progressLabel(item) : goalLabel(id, achievements[id].goals[0]);
        return <button key={id} className={"badge-tile" + (!rank ? " locked" : "")} style={rankStyle(rank)}
          onClick={() => pick(id)} aria-label={badgeLabel(item) + " · " + label + (pinned ? " · Pinned" : "")}>
          {pinned && <Pin size={15} fill="currentColor" className="pin-mark" aria-hidden="true"/>}
          <BadgeArt {...item}/>
          <span className="txt-main">{achievements[id].name}</span>
          <span className="rank-label">{!rank && <IconLock size={13}/>}{rankName(rank)}</span>
          <Progress item={item}/>
          <span className="mini">{label}</span>
        </button>;
      })}
    </div>
    {selected && <BadgeDetails key={selected.id} item={selected} pins={pins} open={open} close={close}/>}
    <Dialog open={info} onClose={() => setInfo(false)} title="How achievements work"
      line={`Each badge follows the VIP ranks from Copper to Onyx. Three-step badges stop at Gold. Your bar measures progress from the last milestone to the next. Ranks never expire. Pin up to ${badgeLimit} badges to show their current ranks on your profile. Only you can see your progress.`}>
      <button className="pill pill-ink pill-lg" onClick={() => setInfo(false)}>Got it</button>
    </Dialog>
  </>;
}
