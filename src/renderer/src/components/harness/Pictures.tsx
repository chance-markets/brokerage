"use client";

/**
 * Pictures in a chat: the owner pastes, drops or picks one (a chart, a screenshot), it's made small here before it's
 * sent, and the chat shows it in their message. A sent picture is read back by its id when the chat shows it.
 */
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconClose } from "@/components/kit/house-icons";
import { useBunker } from "@/components/providers/BunkerProvider";

export const MAX_PICTURES = 4;
/** The longest side a picture is sent at: enough to read a chart's numbers. */
const SIDE = 1568;
/** What one picture may weigh as it's sent (the server takes about a megabyte). */
const MAX_CHARS = 1_300_000;

/** A picture made small enough to send: a JPEG data: address, its longest side at most SIDE. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [side, quality] of [[SIDE, 0.88], [SIDE, 0.72], [1100, 0.72], [800, 0.7]] as const) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const g = canvas.getContext("2d");
      if (!g) throw new Error("no canvas");
      // A transparent screenshot reads on white, as it was shown.
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.length <= MAX_CHARS) return url;
    }
    throw new Error("too big");
  } finally {
    bitmap.close();
  }
}

/** The pictures waiting to go with the next message. */
export function usePictures() {
  const [list, setList] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const add = useCallback(async (files: File[]) => {
    setError(null);
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    const made: string[] = [];
    for (const f of images) {
      try {
        made.push(await shrink(f));
      } catch {
        setError("That picture couldn't be read. Try a PNG or JPEG.");
      }
    }
    setList((cur) => {
      const next = [...cur, ...made];
      if (next.length > MAX_PICTURES) setError(`Up to ${MAX_PICTURES} pictures go with one message.`);
      return next.slice(0, MAX_PICTURES);
    });
  }, []);
  const remove = useCallback((i: number) => setList((cur) => cur.filter((_, j) => j !== i)), []);
  const clear = useCallback(() => { setList([]); setError(null); }, []);
  return { list, error, add, remove, clear, set: setList };
}

/** The pictures waiting to be sent, above the box you write in: each can be taken out. */
export function PictureTray({ list, onRemove }: { list: string[]; onRemove: (i: number) => void }) {
  if (!list.length) return null;
  return (
    <div className="pic-tray">
      {list.map((src, i) => (
        <span key={`${i}-${src.length}`} className="pic-tray-one">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="" />
          <button type="button" className="pic-tray-out" onClick={() => onRemove(i)} aria-label="Take this picture out">
            <IconClose size={14} />
          </button>
        </span>
      ))}
    </div>
  );
}

const seen = new Map<string, string>();

/** A picture in the owner's message: a sent one by its id (read once), or one still on its way (its data: address). */
export function ChatPicture({ src }: { src: string }) {
  const { api } = useBunker();
  const local = src.startsWith("data:image/");
  const [url, setUrl] = useState<string | null>(local ? src : seen.get(src) ?? null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (local || seen.has(src)) return;
    let live = true;
    api<{ picture: string }>(`/api/harness/pictures/${encodeURIComponent(src)}`).then((r) => {
      seen.set(src, r.picture);
      if (live) setUrl(r.picture);
    }, () => {});
    return () => { live = false; };
  }, [api, local, src]);
  if (!url) return <span className="chat-pic is-loading" aria-hidden />;
  return (
    <>
      <button type="button" className="chat-pic" onClick={() => setBig(true)} aria-label="See the picture larger">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" />
      </button>
      <Dialog open={big} onClose={() => setBig(false)} title="Picture" className="pic-dialog">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="pic-big" src={url} alt="" />
      </Dialog>
    </>
  );
}
