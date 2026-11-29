"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconCheck } from "@/components/kit/house-icons";
import { useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";
import { lookSrc, namesLine, type AgentView, type ChatView, type RoomView } from "@/lib/harness";

/** The most agents a room holds, as the server keeps it. */
const MOST = 6;

/** Faces of a room's agents, overlapping a little: the lead in front. */
export function RoomFaces({ members, size = 34 }: { members: Pick<RoomView["members"][number], "id" | "look">[]; size?: number }) {
  const shown = members.slice(0, 3);
  const face = Math.round(size * (shown.length > 1 ? 0.66 : 1));
  return (
    <span className={cx("room-faces", `is-${shown.length}`)} style={{ width: size, height: size }} aria-hidden>
      {shown.map((m, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={m.id} src={lookSrc(m.look)} alt="" width={face} height={face} style={{ width: face, height: face, zIndex: shown.length - i }} />
      ))}
    </span>
  );
}

/**
 * Who's in a room: pick two to six of the team (the first picked leads, and answers when nobody is named) and,
 * optionally, a name. Making a room, or changing an existing one's people.
 */
export function RoomPeople({ open, onClose, room, onDone }: {
  open: boolean;
  onClose: () => void;
  /** The room being changed; none: a new one. */
  room?: RoomView | null;
  onDone: (r: { room: RoomView; chat?: ChatView }) => void;
}) {
  const { api } = useBunker();
  const [team, setTeam] = useState<AgentView[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setPicked(room ? room.members.map((m) => m.id) : []);
    setName(room?.name ?? "");
    api<{ agents: AgentView[] }>("/api/harness/agents").then((r) => setTeam(r.agents), () => setTeam([]));
  }, [open, room, api]);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MOST ? p : [...p, id]));
  const names = picked.map((id) => team?.find((a) => a.id === id)?.name).filter((n): n is string => !!n);
  const save = async () => {
    if (picked.length < 2 || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = room
        ? await api<{ room: RoomView }>(`/api/harness/rooms/${room.id}`, { method: "PATCH", body: { members: picked, ...(name.trim() ? { name: name.trim() } : {}) } })
        : await api<{ room: RoomView; chat: ChatView }>("/api/harness/rooms", { body: { members: picked, ...(name.trim() ? { name: name.trim() } : {}) } });
      onDone(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title={room ? "Who's in the room" : "A new room"} className="room-dialog">
      <div className="room-pick" role="group" aria-label="Agents in the room">
        {(team ?? []).map((a) => {
          const at = picked.indexOf(a.id);
          return (
            <button key={a.id} type="button" className={cx("room-pick-row", at >= 0 && "is-on")} aria-pressed={at >= 0} onClick={() => toggle(a.id)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={lookSrc(a.look)} alt="" width={32} height={32} />
              <span className="room-pick-copy">
                <span className="room-pick-name">{a.name}</span>
                <span className="room-pick-title">{a.title}</span>
              </span>
              <span className="room-pick-mark">{at === 0 ? "Leads" : at > 0 ? <IconCheck size={16} /> : null}</span>
            </button>
          );
        })}
      </div>
      <label className="room-name">
        <span className="sr-only">Room name</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={names.length ? namesLine(names) : "Name the room"} />
      </label>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="room-go">
        <button type="button" className="pill pill-ink" disabled={picked.length < 2 || busy} aria-busy={busy || undefined} onClick={() => void save()}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {room ? "Save" : "Open the room"}
        </button>
      </div>
    </Dialog>
  );
}
