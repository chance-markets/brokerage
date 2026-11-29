"use client";

import { CARD, SOFT, TINT, ShareCardDialog, fit, paintBrand, paintScene, paintSite, pctText, track, type CardKit, type CardOptions, type Scene } from "@/components/trade/PnlCard";
import { formatUsd } from "@/lib/format";
import { fmtPrice } from "@/lib/dv/market";

/** One option, frozen when its card opens: the picture never changes under a copy. */
export interface OptionCardData {
  /** "ETH 2,350 call": the option without its date. */
  name: string;
  long: boolean;
  /** Its expiry, as the row says it: "30 Oct". */
  expiry: string;
  /** Still held, closed by a trade, or held until it expired. */
  state: "open" | "closed" | "settled";
  pnlUsd: number;
  /** Profit over what it cost (for a short, what it brought in), as a fraction (0.42 = +42%). */
  ret: number;
  /** The average price paid, or sold at for a short. */
  avgPx: number;
  /** The price now; for a closed one what it closed at; for an expired one what each was worth at expiry. */
  markPx: number | null;
  /** Derive's name for it, for the file's name. */
  instrument: string;
}

/** Which way and until when, beside the option's name. */
const SIDE: Record<OptionCardData["state"], (d: OptionCardData) => string> = {
  open: (d) => `${d.long ? "Long" : "Short"}, ${d.expiry}`,
  closed: (d) => `${d.long ? "Long" : "Short"}, closed`,
  settled: (d) => `${d.long ? "Long" : "Short"}, settled ${d.expiry}`,
};
/** What it was paid (or sold at), then where it ended up. */
function priceLine(d: OptionCardData): string {
  const paid = `${d.long ? "Paid" : "Sold at"} ${fmtPrice(d.avgPx)}`;
  const px = d.markPx && d.markPx > 0 ? fmtPrice(d.markPx) : "0";
  const last = d.state === "open" ? (d.markPx ? `Now ${px}` : null)
    : d.state === "closed" ? `${d.long ? "Sold" : "Bought back"} ${px}`
    : `At expiry ${px}`;
  return [paid, last].filter(Boolean).join("     ");
}

/** The art: Star Puffs in the same toy studio as the Perps and Predictions cards, with an option that paid (or didn't). */
const WINS: Scene[] = [
  { id: "opt-win-tangerine", src: "/pnl/opt-win-tangerine-6f969b2a.webp", label: "Tangerine bowls a strike" },
  { id: "opt-win-cyan", src: "/pnl/opt-win-cyan-55d2299c.webp", label: "Cyan's star kite flies high" },
  { id: "opt-win-jade", src: "/pnl/opt-win-jade-ae8c0aa1.webp", label: "Jade's hourglass of stars" },
];
const LOSSES: Scene[] = [
  { id: "opt-loss-tangerine", src: "/pnl/opt-loss-tangerine-daae3499.webp", label: "Every pin still standing" },
  { id: "opt-loss-cyan", src: "/pnl/opt-loss-cyan-7fe408d8.webp", label: "Cyan's kite came down" },
  { id: "opt-loss-jade", src: "/pnl/opt-loss-jade-fa3c989d.webp", label: "Jade's hourglass ran out" },
];

/** Draw the card: the scene full-bleed, and the option set on its empty left, as the Perps card sets a trade. */
export function drawOptionCard(ctx: CanvasRenderingContext2D, d: OptionCardData, o: CardOptions, scene: HTMLImageElement, mark: HTMLCanvasElement, family: string) {
  const { H, PAD, TEXT_W } = CARD;
  paintScene(ctx, scene);
  paintBrand(ctx, mark, family);

  // The option, then which way and until when, softened beside it.
  const side = SIDE[d.state](d);
  track(ctx, "-0.02em");
  ctx.font = `500 44px ${family}`;
  const sideW = ctx.measureText(side).width + 26;
  const nameSize = fit(ctx, d.name, 600, 64, TEXT_W - sideW, family);
  // The result: the percentage is the headline unless only the amount is wanted.
  const pct = pctText(d.ret), usd = formatUsd(d.pnlUsd, { sign: true });
  const hero = o.show === "usd" ? usd : pct;
  track(ctx, "-0.025em");
  const size = fit(ctx, hero, 600, 176, TEXT_W, family);
  const second = o.show === "both";
  const prices = o.prices ? priceLine(d) : "";

  // Baseline to baseline, set as one block centred between the brand and the address.
  const gapHero = 30 + size * 0.74, gapSecond = 76, gapPrices = second ? 66 : 82;
  const block = nameSize * 0.72 + gapHero + (second ? gapSecond : 0) + (prices ? gapPrices : 0);
  const top = 150, bottom = H - PAD - 60;
  let y = Math.round((top + bottom) / 2 - block / 2 + nameSize * 0.72);

  track(ctx, "-0.02em");
  ctx.font = `600 ${nameSize}px ${family}`;
  ctx.fillStyle = "#fff";
  ctx.fillText(d.name, PAD, y);
  const nameW = ctx.measureText(d.name).width;
  ctx.font = `500 44px ${family}`;
  ctx.fillStyle = SOFT;
  ctx.fillText(side, PAD + nameW + 26, y);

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

const OPTIONS: CardKit<OptionCardData> = {
  title: "Share this option",
  wins: WINS,
  losses: LOSSES,
  lost: (d) => d.pnlUsd < 0,
  draw: drawOptionCard,
  fileName: (d) => `bunker-${d.instrument.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${d.long ? "long" : "short"}.png`,
  label: (d) => `${d.name} ${d.long ? "long" : "short"} card`,
};

/** Share an option as a picture. */
export function OptionShareDialog({ data, onClose }: { data: OptionCardData | null; onClose: () => void }) {
  return <ShareCardDialog kit={OPTIONS} data={data} onClose={onClose} />;
}
