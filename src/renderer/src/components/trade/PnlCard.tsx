"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check } from "@/components/kit/Check";
import { Dialog } from "@/components/kit/Dialog";
import { IconCheck } from "@/components/kit/house-icons";
import { Tabs } from "@/components/kit/Tabs";
import { formatUsd } from "@/lib/format";
import type { Side } from "@/lib/hl/types";
import { fmtPct, fmtPx } from "./format";

/** One open trade, frozen when the card opens: the picture never changes under a copy. */
export interface PnlCardData {
  coin: string;
  side: Side;
  leverage: number;
  pnlUsd: number;
  /** Return on the margin, as a fraction (0.542 = +54.2%). */
  roe: number;
  entryPx: number;
  /** The price now, or for a closed trade the price it closed at. */
  markPx: number | null;
  pxDecimals: number;
  /** A trade already closed: its realized result, and "Exit" for the second price. */
  closed?: boolean;
}

export type Show = "both" | "pct" | "usd";
export interface Scene { id: string; src: string; label: string }
/** How a card is drawn: the result as a percentage, an amount or both, and whether its prices show. */
export interface CardOptions { show: Show; prices: boolean }

/**
 * A kind of card, for the share dialog: its own pictures (for a win and for a loss), how it draws, and its names.
 * Perps and Predictions each bring one; any card can wear any of its kind's pictures.
 */
export interface CardKit<T> {
  title: string;
  wins: Scene[];
  losses: Scene[];
  /** It went badly: it starts on a picture for a loss. */
  lost(d: T): boolean;
  draw(ctx: CanvasRenderingContext2D, d: T, o: CardOptions, scene: HTMLImageElement, mark: HTMLCanvasElement, family: string): void;
  fileName(d: T): string;
  /** What the picture shows, for a screen reader. */
  label(d: T): string;
}

/**
 * The art: Star Puffs in their toy studio, the left of each frame left empty for the words. Each file name carries a
 * fingerprint of its picture, so an edited one gets a new address and no cache keeps showing the old one.
 */
const WINS: Scene[] = [
  { id: "win-trader", src: "/pnl/win-trader-532bc42c.webp", label: "Trader dancing" },
  { id: "win-privacy", src: "/pnl/win-privacy-b0939f6d.webp", label: "Privacy Agent on its coins" },
  { id: "win-scout", src: "/pnl/win-scout-465befa8.webp", label: "Scout on a rocket" },
];
const LOSSES: Scene[] = [
  { id: "loss-trader", src: "/pnl/loss-trader-38bb3f18.webp", label: "Trader slipped" },
  { id: "loss-privacy", src: "/pnl/loss-privacy-6c124e08.webp", label: "Privacy Agent can't watch" },
  { id: "loss-chief", src: "/pnl/loss-chief-ad07a1ca.webp", label: "Chief in the rain" },
];
const SHOWS: { label: string; value: Show }[] = [
  { label: "Both", value: "both" },
  { label: "Percent", value: "pct" },
  { label: "Amount", value: "usd" },
];

/** X shows 16:9 pictures whole in the timeline. The words keep to the empty left of each scene. */
export const CARD = { W: 1600, H: 900, PAD: 76, TEXT_W: 820 } as const;
const { W, H, PAD, TEXT_W } = CARD;
/** Tonal, not loud: a pale tint of the result over the scene's own colour. The rest is white, or white softened. */
export const TINT = { win: "#c9f7dc", loss: "#ffd3da" } as const;
export const SOFT = "rgba(255,255,255,0.68)";

const images = new Map<string, Promise<HTMLImageElement>>();
function load(src: string): Promise<HTMLImageElement> {
  let p = images.get(src);
  if (!p) {
    p = new Promise((res, rej) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => res(img);
      img.onerror = () => { images.delete(src); rej(new Error(`Couldn't load ${src}`)); };
      img.src = src;
    });
    images.set(src, p);
  }
  return p;
}

/** A fine film grain, the same every time (a seeded tile), so a smooth backdrop never bands. */
let grainTile: HTMLCanvasElement | null = null;
function grain(): HTMLCanvasElement {
  if (grainTile) return grainTile;
  const c = document.createElement("canvas");
  c.width = c.height = 160;
  const x = c.getContext("2d")!;
  const img = x.createImageData(160, 160);
  let seed = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = seed % 256;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return (grainTile = c);
}

/** The app's own wordmark, in white: its black artwork filled through its own alpha. */
export async function whiteWordmark(): Promise<HTMLCanvasElement> {
  const img = await load("/brand/logo-dark.png");
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const x = c.getContext("2d")!;
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = "source-in";
  x.fillStyle = "#fff";
  x.fillRect(0, 0, c.width, c.height);
  return c;
}

/** The font the app is set in, once it has loaded, so the card reads like the app. */
export async function appFont(): Promise<string> {
  const family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  try { await Promise.all([document.fonts.load(`600 100px ${family}`), document.fonts.load(`500 40px ${family}`)]); } catch {}
  return family;
}

/** A result as a percentage: one decimal, none from 100% up. */
export const pctText = (roe: number) => fmtPct(roe * 100, Math.abs(roe * 100) >= 100 ? 0 : 1);

/** Letter spacing, where the browser's canvas has it. */
export function track(ctx: CanvasRenderingContext2D, v: string) {
  if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = v;
}

/** The scene full-bleed (cropped to 16:9 around its middle), with grain on the picture only, under the words. */
export function paintScene(ctx: CanvasRenderingContext2D, scene: HTMLImageElement) {
  ctx.clearRect(0, 0, W, H);
  const s = Math.max(W / scene.naturalWidth, H / scene.naturalHeight);
  const sw = scene.naturalWidth * s, sh = scene.naturalHeight * s;
  ctx.drawImage(scene, (W - sw) / 2, (H - sh) / 2, sw, sh);
  // You feel it; the text stays crisp.
  ctx.save();
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = 0.07;
  ctx.fillStyle = ctx.createPattern(grain(), "repeat")!;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
}

/** The brand, top left. */
export function paintBrand(ctx: CanvasRenderingContext2D, mark: HTMLCanvasElement, family: string) {
  const mh = 38, mw = (mark.width / mark.height) * mh;
  ctx.drawImage(mark, PAD, PAD - 6, mw, mh);
  track(ctx, "-0.01em");
  ctx.font = `500 36px ${family}`;
  ctx.fillStyle = SOFT;
  ctx.fillText("Brokerage", PAD + mw + 16, PAD + 26);
}

/** Where it came from, bottom left. */
export function paintSite(ctx: CanvasRenderingContext2D, family: string) {
  track(ctx, "0em");
  ctx.font = `500 30px ${family}`;
  ctx.fillStyle = SOFT;
  ctx.fillText("brokerage.chance.cc", PAD, H - PAD + 4);
}

/** The largest size up to `max` at which `text` fits `width`. */
export function fit(ctx: CanvasRenderingContext2D, text: string, weight: number, max: number, width: number, family: string): number {
  let size = max;
  for (; size > 24; size -= 4) {
    ctx.font = `${weight} ${size}px ${family}`;
    if (ctx.measureText(text).width <= width) break;
  }
  return size;
}

/** Draw the card: the scene full-bleed (cropped to 16:9 around its middle), and the trade set on its empty left. */
export function drawPnlCard(ctx: CanvasRenderingContext2D, d: PnlCardData, o: CardOptions, scene: HTMLImageElement, mark: HTMLCanvasElement, family: string) {
  paintScene(ctx, scene);
  paintBrand(ctx, mark, family);
  const tint = d.pnlUsd >= 0 ? TINT.win : TINT.loss;
  const soft = SOFT;
  const ls = (v: string) => track(ctx, v);

  // The trade, set as one block centred between the brand and the address, whatever it shows.
  const side = `${d.side === "long" ? "Long" : "Short"} ${d.leverage}x`;
  const pct = pctText(d.roe), usd = formatUsd(d.pnlUsd, { sign: true });
  const hero = o.show === "usd" ? usd : pct;
  ls("-0.025em");
  const size = fit(ctx, hero, 600, 176, TEXT_W, family);
  const second = o.show === "both";
  const prices = o.prices ? [`Entry ${fmtPx(d.entryPx, d.pxDecimals)}`, d.markPx != null ? `${d.closed ? "Exit" : "Price"} ${fmtPx(d.markPx, d.pxDecimals)}` : null].filter(Boolean).join("     ") : "";
  // Baseline to baseline: the coin line, the result (cap height ~0.72 of its size), then what follows.
  const gapHero = 30 + size * 0.74, gapSecond = 76, gapPrices = second ? 66 : 82;
  const block = 64 * 0.72 + gapHero + (second ? gapSecond : 0) + (prices ? gapPrices : 0);
  const top = 150, bottom = H - PAD - 60;
  const coinY = Math.round((top + bottom) / 2 - block / 2 + 64 * 0.72);

  ls("-0.02em");
  ctx.font = `600 64px ${family}`;
  ctx.fillStyle = "#fff";
  ctx.fillText(d.coin, PAD, coinY);
  const coinW = ctx.measureText(d.coin).width;
  ctx.font = `500 44px ${family}`;
  ctx.fillStyle = soft;
  ctx.fillText(side, PAD + coinW + 26, coinY);

  // The result: the percentage is the headline unless only the amount is wanted.
  ls("-0.025em");
  ctx.font = `600 ${size}px ${family}`;
  ctx.fillStyle = tint;
  let y = coinY + gapHero;
  ctx.fillText(hero, PAD - size * 0.04, y);
  if (second) {
    ls("-0.015em");
    ctx.font = `500 52px ${family}`;
    ctx.fillStyle = "#fff";
    y += gapSecond;
    ctx.fillText(usd, PAD, y);
  }
  if (prices) {
    ls("0em");
    ctx.font = `400 32px ${family}`;
    ctx.fillStyle = soft;
    y += gapPrices;
    ctx.fillText(prices, PAD, y);
  }

  paintSite(ctx, family);
}

const PERPS: CardKit<PnlCardData> = {
  title: "Share this trade",
  wins: WINS,
  losses: LOSSES,
  lost: (d) => d.pnlUsd < 0,
  draw: drawPnlCard,
  fileName: (d) => `brokerage-${d.coin.toLowerCase().replace(/[^a-z0-9]+/g, "") || "trade"}-${d.side}.png`,
  label: (d) => `${d.coin} ${d.side} card`,
};

/** Share a trade as a picture. */
export function PnlShareDialog({ data, onClose }: { data: PnlCardData | null; onClose: () => void }) {
  return <ShareCardDialog kit={PERPS} data={data} onClose={onClose} />;
}

const canShareFiles = () => {
  try {
    return typeof navigator !== "undefined" && !!navigator.canShare?.({ files: [new File([new Uint8Array(1)], "x.png", { type: "image/png" })] });
  } catch {
    return false;
  }
};

/**
 * Share a trade or a bet as a picture: the scene matches how it's going, the words are its own, and the result can
 * show as a percentage, an amount, or both. Copy it, save it, or hand it to the phone's share sheet.
 */
export function ShareCardDialog<T>({ kit, data, onClose }: { kit: CardKit<T>; data: T | null; onClose: () => void }) {
  const [shown, setShown] = useState(data);
  useEffect(() => { if (data) setShown(data); }, [data]);
  const d = shown;
  const [sceneId, setSceneId] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("both");
  const [prices, setPrices] = useState(true);
  const [ready, setReady] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // The canvas mounts with the dialog, a render after it opens: drawing waits for it.
  const [cv, setCv] = useState<HTMLCanvasElement | null>(null);
  const share = useMemo(() => canShareFiles(), []);
  const coarse = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;

  // A new card starts on a scene that fits how it went, picked at random so cards don't all look alike. Any of
  // them can be picked after.
  const all = useMemo(() => [...kit.wins, ...kit.losses], [kit]);
  useEffect(() => {
    if (!data) return;
    const set = kit.lost(data) ? kit.losses : kit.wins;
    setSceneId(set[Math.floor(Math.random() * set.length)].id);
    setSaid(null);
    setErr(null);
  }, [data, kit]);

  const scene = all.find((s) => s.id === sceneId) ?? all[0];
  useEffect(() => {
    if (!d || !cv) return;
    let dead = false;
    setReady(false);
    Promise.all([load(scene.src), whiteWordmark(), appFont()]).then(([img, mark, family]) => {
      if (dead) return;
      kit.draw(cv.getContext("2d")!, d, { show, prices }, img, mark, family);
      setReady(true);
    }, () => { if (!dead) setErr("The picture didn't load. Try again."); });
    return () => { dead = true; };
  }, [d, cv, scene.src, show, prices, kit]);

  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), 2200);
    return () => clearTimeout(t);
  }, [said]);

  const blob = useCallback(() => new Promise<Blob>((res, rej) => {
    if (!cv) return rej(new Error("No picture yet."));
    cv.toBlob((b) => (b ? res(b) : rej(new Error("No picture yet."))), "image/png");
  }), [cv]);

  const copy = async () => {
    setErr(null);
    try {
      // Safari wants the item made inside the click, with the picture still on its way.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob() })]);
      setSaid("Copied");
    } catch {
      setErr("This browser wouldn't copy the picture. Save it instead.");
    }
  };
  const save = async () => {
    setErr(null);
    try {
      const url = URL.createObjectURL(await blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = d ? kit.fileName(d) : "brokerage.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setSaid("Saved");
    } catch {
      setErr("Couldn't save the picture. Try again.");
    }
  };
  const send = async () => {
    setErr(null);
    try {
      const b = await blob();
      await navigator.share({ files: [new File([b], d ? kit.fileName(d) : "brokerage.png", { type: "image/png" })] });
    } catch (e) {
      if ((e as { name?: string } | null)?.name !== "AbortError") setErr("Couldn't open sharing. Copy or save it instead.");
    }
  };

  const primary = coarse && share
    ? { label: "Share", run: send }
    : { label: said === "Copied" ? "Copied" : "Copy picture", run: copy };
  return (
    <Dialog open={!!data} onClose={onClose} title={kit.title}>
      <div className="pnl-preview">
        <canvas ref={setCv} width={W} height={H} className="pnl-canvas" aria-label={d ? kit.label(d) : "Card"} role="img" />
        {!ready && !err ? <span className="skel pnl-skel" aria-hidden /> : null}
      </div>
      <div className="pnl-scenes" role="radiogroup" aria-label="Picture">
        {all.map((s) => (
          <button key={s.id} type="button" role="radio" aria-checked={s.id === scene.id} aria-label={s.label} className="pnl-scene" onClick={() => setSceneId(s.id)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.src} alt="" draggable={false} />
          </button>
        ))}
      </div>
      <div className="pnl-opts">
        <Tabs value={show} options={SHOWS} onChange={setShow} label="Result" size="sm" />
        <Check checked={prices} onChange={setPrices}>Prices</Check>
      </div>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions pnl-actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!ready || undefined} onClick={() => { if (ready) void primary.run(); }}>
          {primary.label === "Copied" ? <IconCheck /> : null}
          {primary.label}
        </button>
        <div className="pnl-more">
          {coarse && share ? <button type="button" className="text-action" onClick={() => { if (ready) void copy(); }}>{said === "Copied" ? "Copied" : "Copy"}</button> : null}
          <button type="button" className="text-action" onClick={() => { if (ready) void save(); }}>{said === "Saved" ? "Saved" : "Save as PNG"}</button>
          {!coarse && share ? <button type="button" className="text-action" onClick={() => { if (ready) void send(); }}>Share</button> : null}
        </div>
      </div>
    </Dialog>
  );
}
