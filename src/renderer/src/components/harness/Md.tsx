"use client";

import { memo, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { IconEye } from "@/components/kit/house-icons";

/**
 * A picture in an agent's words loads only once it's asked for. Until then nothing reaches the site it's on, so a
 * page an agent read can't have the chat call out to it by itself (with what it knows in the address).
 */
function Picture({ src, alt }: { src?: string | Blob; alt?: string }) {
  const [shown, setShown] = useState(false);
  if (typeof src !== "string" || !src) return null;
  let host: string;
  try {
    const url = new URL(src, window.location.href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    host = url.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
  if (shown) return <img className="md-img" src={src} alt={alt ?? ""} referrerPolicy="no-referrer" />;
  return (
    <button type="button" className="md-pic" onClick={() => setShown(true)}>
      <IconEye size={16} aria-hidden />
      <span>Show picture from {host}</span>
    </button>
  );
}

/** The words inside a link, as plain text. */
const textOf = (n: ReactNode): string => (typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : "");

/**
 * Links leave Brokerage in a new tab, and when their words don't already say where they go, the site they go to
 * shows beside them. Brokerage's page for connecting a computer is never a link here: its code is typed, from the app.
 */
function A({ href, children }: { href?: string; children?: ReactNode }) {
  if (!href) return <>{children}</>;
  let url: URL | null = null;
  try { url = new URL(href); } catch { /* a page of this site */ }
  if (url && !/^(https?|mailto):$/.test(url.protocol)) return <>{children}</>;
  const ours = !url || /(^|\.)chance\.cc$/i.test(url.hostname);
  if (ours && /^\/connect\/?$/i.test(url ? url.pathname : href.split(/[?#]/)[0])) return <>{children}</>;
  const host = url && url.protocol !== "mailto:" ? url.hostname.replace(/^www\./i, "").toLowerCase() : null;
  // Words that are the address itself already say where it goes: the site they name has to be the link's own.
  const named = textOf(children).trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#\s]/)[0];
  return (
    <>
      <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>
      {host && named !== host ? <span className="md-host">{host}</span> : null}
    </>
  );
}

/** A table scrolls on its own when it's wider than the chat. */
const PARTS: Components = {
  a: ({ href, children }) => <A href={href}>{children}</A>,
  img: ({ src, alt }) => <Picture src={src} alt={alt} />,
  table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
};

/** A spaced dash between two thoughts reads better as a comma. */
const calm = (text: string) => text.replace(/\s+[—–]\s+/g, ", ");

/** The Markdown extensions it reads (tables, strikethrough, task lists), one list for every message. */
const PLUGINS = [remarkGfm];

/**
 * An agent's words: Markdown (bold, lists, small tables, links), never raw HTML. Read once per text: while a reply
 * streams in, only the words still arriving are read again, not every message above them.
 */
export const Md = memo(function Md({ text }: { text: string }) {
  return (
    <div className="md">
      <Markdown remarkPlugins={PLUGINS} components={PARTS}>{calm(text)}</Markdown>
    </div>
  );
});
