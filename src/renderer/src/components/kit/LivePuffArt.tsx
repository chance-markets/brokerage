"use client";

import { useId } from "react";
import { FACE_BOX, plateSrc, type LiveWho } from "./live";

/**
 * A live Star Puff's markup: its faceless plate, and the face drawn over the plate's star (eyes, catchlights, mouths,
 * cheeks), which LivePuff (./live) moves. Bare, like every puff: no tile or ring behind it. `floor` stands it on a
 * soft contact shadow.
 */
export function LivePuffArt({ who, size, floor }: { who: LiveWho; size: number; floor?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [left, top, width, height] = FACE_BOX[who];
  return (
    <span className="lp" data-who={who} style={{ ["--s" as string]: `${size}px` }}>
      <span className="lp-body">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={plateSrc(who)} alt="" width={size} height={size} draggable={false} />
        <span className="lp-face" style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}>
          <svg viewBox="0 0 100 94" data-eyes="open" data-mouth="smile" aria-hidden="true">
            <defs>
              <radialGradient id={`eye-${id}`} cx=".38" cy=".3" r=".8">
                <stop offset="0" stopColor="#2a2a33" />
                <stop offset=".6" stopColor="#0b0b0f" />
              </radialGradient>
            </defs>
            <g className="cheeks" fill="#ffb3c0" opacity=".9">
              <ellipse cx="29" cy="61.8" rx="4.3" ry="2.9" />
              <ellipse cx="71.7" cy="61.8" rx="4.3" ry="2.9" />
            </g>
            <g className="look">
              <g className="e-open">
                <g className="eye">
                  <ellipse cx="31.3" cy="48.7" rx="6.4" ry="10" fill={`url(#eye-${id})`} />
                  <ellipse className="glint" cx="33.2" cy="45.1" rx="1.7" ry="2" fill="#fff" />
                </g>
                <g className="eye">
                  <ellipse cx="69.6" cy="48.7" rx="6.4" ry="10" fill={`url(#eye-${id})`} />
                  <ellipse className="glint" cx="71.5" cy="45.1" rx="1.7" ry="2" fill="#fff" />
                </g>
              </g>
              <g className="e-blink" fill="none" stroke="#0b0b0f" strokeWidth="2.4" strokeLinecap="round">
                <path d="M25.9 48.1Q31.3 52.9 36.7 48.1" />
                <path d="M64.2 48.1Q69.6 52.9 75 48.1" />
              </g>
              <g className="e-happy" fill="none" stroke="#0b0b0f" strokeWidth="2.3" strokeLinecap="round">
                <path d="M25.9 50.9Q31.3 44.1 36.7 50.9" />
                <path d="M64.2 50.9Q69.6 44.1 75 50.9" />
              </g>
            </g>
            <g className="mouth">
              <path className="m-smile" d="M40.4 57.2Q50.3 64.6 60.2 57.2" fill="none" stroke="#0b0b0f" strokeWidth="2.1" strokeLinecap="round" />
              <g className="m-open">
                <path d="M43.2 56.4Q50.3 56.4 57.4 56.4Q56.6 63.8 50.3 63.8Q44 63.8 43.2 56.4Z" fill="#0b0b0f" />
                <path d="M46.4 61.6Q50.3 60.2 54.2 61.6Q52.6 63.5 50.3 63.5Q48 63.5 46.4 61.6Z" fill="#ff8fa3" />
              </g>
              <ellipse className="m-o" cx="50.3" cy="60" rx="3.4" ry="4" fill="#0b0b0f" />
            </g>
          </svg>
        </span>
      </span>
      {floor ? <span className="lp-floor" /> : null}
    </span>
  );
}
