"use client";

import { CARD, SOFT, TINT, ShareCardDialog, fit, paintBrand, paintScene, paintSite, pctText, track, type CardKit, type CardOptions, type Scene } from "@/components/trade/PnlCard";
import { formatUsd } from "@/lib/format";
import type { PmPosition } from "@/lib/pm/types";
import { cents } from "./format";

/** One bet, frozen when its card opens: the picture never changes under a copy. */
export interface BetCardData {
  /** What it was a bet on: the market's question. */
  title: string;
  outcome: string;
  /** Still open, sold, or settled one way or the other. */
  state: "open" | "sold" | "won" | "lost";
  pnlUsd: number;
  /** Profit over what the bet cost, as a fraction (0.42 = +42%). */
  ret: number;
  /** The average price paid. */
  avgPx: number;
  /** The price now, the average it sold at, or what it settled at (1 or 0). */
  lastPx: number | null;
  /** The market, for the file's name. */
  slug: string;
}

/** The art: Star Puffs in the same toy studio as the Perps cards, with the call made (or missed) on a bet. */
const WINS: Scene[] = [
  { id: "bet-win-scout", src: "/pnl/bet-win-scout-cb5ad713.webp", label: "Scout saw it coming" },
  { id: "bet-win-chief", src: "/pnl/bet-win-chief-d958f2fd.webp", label: "Chief lifts the cup" },
  { id: "bet-win-trader", src: "/pnl/bet-win-trader-9c8b3d21.webp", label: "Trader's party popper" },
];
const LOSSES: Scene[] = [
  { id: "bet-loss-scout", src: "/pnl/bet-loss-scout-11f104d6.webp", label: "Scout's crystal ball cracked" },
  { id: "bet-loss-bubblegum", src: "/pnl/bet-loss-bubblegum-04cbd8f5.webp", label: "Bubblegum dropped its ice cream" },
  { id: "bet-loss-sky", src: "/pnl/bet-loss-sky-012f756d.webp", label: "Sky's balloon popped" },
];

const STATE: Record<BetCardData["state"], string> = { open: "", sold: "Sold", won: "Won", lost: "Lost" };
const LAST: Record<BetCardData["state"], string> = { open: "Now", sold: "Sold", won: "Settled", lost: "Settled" };

/** `text` cut to fit `width`, ending in an ellipsis when it had to be. */
function clip(ctx: CanvasRenderingContext2D, text: string, width: number, cut = false): string {
  if (!cut && ctx.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** `text` in lines that fit `width`, at most `max` of them; the last ends in an ellipsis when it runs over. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  if (out.length <= max) return out.map((l) => clip(ctx, l, width));
  const kept = out.slice(0, max);
  kept[max - 1] = clip(ctx, `${kept[max - 1]} ${out.slice(max).join(" ")}`, width, true);
  return kept;
}

/** Draw the card: the scene full-bleed, and the bet set on its empty left, question first. */
export function drawBetCard(ctx: CanvasRenderingContext2D, d: BetCardData, o: CardOptions, scene: HTMLImageElement, mark: HTMLCanvasElement, family: string) {
  const { H, PAD, TEXT_W } = CARD;
  paintScene(ctx, scene);
  paintBrand(ctx, mark, family);

  // The question, up to two lines, softened: what the bet was on.
  track(ctx, "-0.01em");
  ctx.font = `500 38px ${family}`;
  const question = wrap(ctx, d.title, TEXT_W, 2);
  // The pick, and how it went.
  const state = STATE[d.state];
  ctx.font = `500 44px ${family}`;
  const stateW = state ? ctx.measureText(state).width + 26 : 0;
  track(ctx, "-0.02em");
  const pickSize = fit(ctx, d.outcome, 600, 64, TEXT_W - stateW, family);
  // The result: the percentage is the headline unless only the amount is wanted.
  const pct = pctText(d.ret), usd = formatUsd(d.pnlUsd, { sign: true });
  const hero = o.show === "usd" ? usd : pct;
  track(ctx, "-0.025em");
  const size = fit(ctx, hero, 600, 176, TEXT_W, family);
  const second = o.show === "both";
  const prices = o.prices ? [`Avg ${cents(d.avgPx)}`, d.lastPx != null ? `${LAST[d.state]} ${cents(d.lastPx)}` : null].filter(Boolean).join("     ") : "";

  // Baseline to baseline, set as one block centred between the brand and the address.
  const lineGap = 48, gapPick = 36 + pickSize * 0.72, gapHero = 30 + size * 0.74, gapSecond = 76, gapPrices = second ? 66 : 82;
  const block = 38 * 0.72 + (question.length - 1) * lineGap + gapPick + gapHero + (second ? gapSecond : 0) + (prices ? gapPrices : 0);
  const top = 150, bottom = H - PAD - 60;
  let y = Math.round((top + bottom) / 2 - block / 2 + 38 * 0.72);

  track(ctx, "-0.01em");
  ctx.font = `500 38px ${family}`;
  ctx.fillStyle = SOFT;
  question.forEach((l, i) => ctx.fillText(l, PAD, y + i * lineGap));
  y += (question.length - 1) * lineGap + gapPick;

  track(ctx, "-0.02em");
  ctx.font = `600 ${pickSize}px ${family}`;
  ctx.fillStyle = "#fff";
  ctx.fillText(d.outcome, PAD, y);
  if (state) {
    const w = ctx.measureText(d.outcome).width;
    ctx.font = `500 44px ${family}`;
    ctx.fillStyle = SOFT;
    ctx.fillText(state, PAD + w + 26, y);
  }

  track(ctx, "-0.025em");
  ctx.font = `600 ${size}px ${family}`;
  ctx.fillStyle = d.pnlUsd >= 0 ? TINT.win : TINT.loss;
  y += gapHero;
  ctx.fillText(hero, PAD - size * 0.04, y);
  if (second) {
    track(ctx, "-0.015em");
    ctx.font = `500 52px ${family}`;
    ctx.fillStyle = "#fff";
    y += gapSecond;
    ctx.fillText(usd, PAD, y);
  }
  if (prices) {
    track(ctx, "0em");
    ctx.font = `400 32px ${family}`;
    ctx.fillStyle = SOFT;
    y += gapPrices;
    ctx.fillText(prices, PAD, y);
  }
  paintSite(ctx, family);
}

const BETS: CardKit<BetCardData> = {
  title: "Share this bet",
  wins: WINS,
  losses: LOSSES,
  lost: (d) => d.pnlUsd < 0,
  draw: drawBetCard,
  fileName: (d) => `bunker-${(d.slug || "bet").toLowerCase().replace(/[^a-z0-9-]+/g, "-").slice(0, 60)}-${d.outcome.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`,
  label: (d) => `${d.outcome} on ${d.title}`,
};

/** Share a bet as a picture. */
export function BetShareDialog({ data, onClose }: { data: BetCardData | null; onClose: () => void }) {
  return <ShareCardDialog kit={BETS} data={data} onClose={onClose} />;
}

/** A holding as a card: open, or ended and waiting to be collected or cleared. */
export function betCardOf(p: PmPosition): BetCardData {
  const won = p.redeemable && p.value > 0.004;
  return {
    title: p.title, outcome: p.outcome, state: p.redeemable ? (won ? "won" : "lost") : "open",
    pnlUsd: p.pnl, ret: p.pnlPct / 100, avgPx: p.avgPrice, lastPx: p.redeemable ? (won ? 1 : 0) : p.price, slug: p.eventSlug || p.slug,
  };
}
