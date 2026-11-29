"use client";

import { useState } from "react";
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

/** Links leave Brokerage in a new tab; a table scrolls on its own when it's wider than the chat. */
const PARTS: Components = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
  img: ({ src, alt }) => <Picture src={src} alt={alt} />,
  table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
};

/** A spaced dash between two thoughts reads better as a comma. */
const calm = (text: string) => text.replace(/\s+[—–]\s+/g, ", ");

/** An agent's words: Markdown (bold, lists, small tables, links), never raw HTML. */
export function Md({ text }: { text: string }) {
  return (
    <div className="md">
      <Markdown remarkPlugins={[remarkGfm]} components={PARTS}>{calm(text)}</Markdown>
    </div>
  );
}
