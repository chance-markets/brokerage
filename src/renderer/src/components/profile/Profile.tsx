"use client";

import { startTransition, useState } from "react";
import { ScreenSwap } from "@/components/kit/motion";
import { Globe, Link2 } from "lucide-react";
import { IconEdit, IconEye, IconLock, IconNext } from "@/components/kit/house-icons";
import { Dialog } from "@/components/kit/Dialog";
import { useToast } from "@/components/providers/ToastProvider";
import { profilePath, type Identity, type MyProfile, type ProfileSettings } from "@/lib/profile";
import { Achievements, ProfileBadges } from "./Achievements";
import { Avatar, Tickets } from "./Avatar";
import { CopyLink, Heading, Summary } from "./Common";
import { EditProfile, Studio } from "./Editor";
import { Invitations, leftLabel, Welcome } from "./Invitations";
import { useProfile } from "./ProfileProvider";
import { ProfileBio, PublicCard } from "./PublicCard";
import { TerminalBoxes } from "./TerminalBoxes";
import { VipLevels } from "./Vip";

type View = "profile" | "edit" | "avatar" | "invites" | "public" | "vip" | "welcome" | "achievements";

export function Profile() {
  const { profile, error, reload } = useProfile();
  if (!profile) return <div className="pane-wait" role="status">
    {error ? <><p className="t-line">{error}</p><button className="pill pill-ink" onClick={reload}>Try again</button></> :
      <span className="spin" aria-label="Loading profile"/>}
  </div>;
  return <Account profile={profile}/>;
}

function Account({ profile: p }: { profile: MyProfile }) {
  const { siteOrigin, save, error: loadError, reload } = useProfile();
  const toast = useToast();
  const [view, setView] = useState<View>("profile");
  const [draft, setDraft] = useState<Identity | null>(null);
  const [invite, setInvite] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const path = profilePath(p.username);
  const url = p.public ? new URL(siteOrigin).host + path : "";
  const setup = !p.nickname || !p.username;

  function open(v: View) {
    if (saving) return;
    startTransition(() => {
      setError(null);
      if (v === "profile") setDraft(null);
      setView(v);
    });
    if (window.scrollY > 0) window.scrollTo({ top: 0 });
  }
  function home() { open("profile"); }
  function collection() {
    open("achievements");
    reload();
  }
  function edit() {
    setConfirm(false);
    setDraft({ nickname: p.nickname, username: p.username, avatar: p.avatar });
    open("edit");
  }
  async function commit(change: Partial<ProfileSettings>, stay = false) {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await save(change);
      if (!stay) home();
      toast({ title: "public" in change ? change.public ? "Your profile is public" : "Your profile is private" : "Profile saved" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t save your changes. Try again.");
    } finally { setSaving(false); }
  }
  const preview = (v: View) => <button className="preview-action" onClick={() => open(v)}><IconEye size={17}/>Preview</button>;
  const makePublic = () => setConfirm(true);
  const visibility = () => p.public ? void commit({ public: false }) : makePublic();
  const publish = () => { setConfirm(false); void commit({ public: true }, true); };
  const cancel = () => setConfirm(false);
  const closeStudio = () => open(draft ? "edit" : "profile");

  function screen() {
    if (view === "vip") return <VipLevels profile={p} back={home}/>;
    if (view === "achievements") return <Achievements profile={p} back={home} setup={edit}/>;
    if (view === "invites") return <Invitations profile={p} back={home} preview={(i) => { setInvite(i); open("welcome"); }}/>;
    if (view === "welcome") return <>
      <Heading title="Invite preview" back={() => open("invites")} />
      <Welcome invite={{ nickname: p.nickname, avatar: p.avatar, used: p.invites[invite].used }} preview />
    </>;
    if (view === "avatar") return <Studio draft={!!draft} initial={draft ? draft.avatar : p.avatar} back={closeStudio} busy={saving}
      confirm={(avatar) => {
        if (draft) { setDraft({ ...draft, avatar }); open("edit"); }
        else void commit({ avatar });
      }} />;
    if (view === "edit" && draft) return <EditProfile profile={p} draft={draft} set={setDraft} back={home} save={() => void commit(draft)} studio={() => open("avatar")} busy={saving}/>;
    if (view === "public") return <>
      <Heading title="Profile preview" back={home} action={p.public ? <CopyLink path={path} name="profile link" className="strong"/> :
        <button className="pbtn strong" onClick={makePublic} disabled={saving}>Make public</button>}/>
      <PublicCard profile={p} />
      <div className="private-note">{p.public ? <><Link2 size={16}/>{url}</> : <><IconLock size={16}/>Private · Only you can see this preview</>}</div>
    </>;
    return <>
      <Heading title="Profile"
        action={<button className="pbtn strong" onClick={edit}><IconEdit size={16}/>{setup ? "Set up profile" : "Edit profile"}</button>}
        tag={<span className="tag">{p.public ? <><Globe size={14}/>Public</> : <><IconLock size={14}/>Private</>}</span>} />
      <ProfileBio profile={p} edit={() => open("avatar")} vip={() => open("vip")}/>
      {(p.pending || loadError) && <p className="pending" role="status">Showing the last available stats. <button onClick={reload}>Refresh</button></p>}
      <div className="profile-actions">
        {p.achievements && <ProfileBadges badges={p.badges} items={p.achievements} showAll={collection}/>}
        <TerminalBoxes />
        <div>
          <div className="hrow section-label"><h2 className="subheading">Visibility</h2>{preview("public")}</div>
          <div className="private-block privacy">
            <button type="button" className="opt-row hrow" role="switch" aria-checked={p.public} disabled={saving} onClick={visibility}>
              <Summary title="Public profile" detail={p.public ? "Anyone with your link can see your stats and pinned badges."
                : p.username ? "Your stats and badges stay private. In Send, others see only your avatar, nickname and @username."
                : "Set a username to receive money in Send. Your profile can stay private."} />
              <span className="switch" />
            </button>
            {p.public && <div className="shareline"><span><Link2 size={16}/><span className="cut">{url}</span></span><CopyLink path={path} name="profile link"/></div>}
          </div>
        </div>
        <button className="invite-row" onClick={() => { open("invites"); reload(); }}>
          <Tickets/><Summary title="Invite friends" detail={leftLabel(p)}/><IconNext size={19}/>
        </button>
      </div>
    </>;
  }
  return <div className="chance-profile profile-main">
    <ScreenSwap key={view}>
      <div className={"page-in is-" + view}>
        {screen()}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </ScreenSwap>
    <Dialog open={confirm} onClose={cancel} title={setup ? "Choose your username" : "Make your profile public?"}
      mark={<span className="chance-profile"><Avatar avatar={p.avatar} size={62}/></span>}
      line={setup ? "Set a nickname and a unique username before sharing your profile." : "Anyone with your link can see your nickname, username, avatar, VIP level, pinned badges with ranks and all four stats. Your progress, balance and chat history stay private."}>
      <div className="profile-dialog-actions">
        <button type="button" className="pill pill-ink pill-lg" onClick={setup ? edit : publish}>{setup ? "Set up profile" : "Make public"}</button>
        <button type="button" className="text-action is-quiet" onClick={cancel}>Cancel</button>
      </div>
    </Dialog>
  </div>;
}
