/** Anything with an amount format: a token. */
export interface Asset { decimals: number; label: string; usdPegged: boolean }

const MINUS = "−";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "$1,240.00". Negatives use a true minus. `sign` adds "+" to positives. */
export function formatUsd(value: number, opts: { sign?: boolean } = {}): string {
  const abs = usd.format(Math.abs(value));
  if (value < 0 && Math.abs(value) >= 0.005) return MINUS + abs;
  if (opts.sign && value >= 0.005) return "+" + abs;
  return abs;
}

/** Base units to a plain decimal string, trimmed: 12500000n (6 dp) -> "12.5". */
export function unitsToDecimal(units: bigint, decimals: number): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return (neg ? "-" : "") + whole.toString() + (frac ? "." + frac : "");
}

/** Base units to a JS number (display maths only; never for amounts sent on-chain). */
export function unitsToNumber(units: bigint, decimals: number): number {
  return Number(unitsToDecimal(units, decimals));
}

/** The decimal separator people use here: "," in much of Europe, "." elsewhere. */
function localeDecimal(): string {
  try {
    return new Intl.NumberFormat(typeof navigator !== "undefined" ? navigator.language : "en-US").formatToParts(1.1).find((p) => p.type === "decimal")?.value ?? ".";
  } catch { return "."; }
}

/**
 * Parse what someone typed into base units. Returns null for anything that isn't a clean amount.
 * "1,000.50" and "1 000,50" both work; "12,5" is 12.5, not 125; "0,077" is 0.077 (nobody groups thousands after a 0).
 */
export function parseUnits(input: string, decimals: number): bigint | null {
  let s = input.replace(/[\s$\u00a0]/g, "");
  const hasDot = s.includes("."), commas = (s.match(/,/g) || []).length;
  if (commas && !hasDot) {
    // One comma followed by exactly three digits is ambiguous ("1,000"); let the locale decide. Thousands are only
    // grouped after a first group that doesn't start with 0, so "0,077" can only be a decimal comma.
    const decimalComma = commas === 1 && (!/^[1-9]\d{0,2},\d{3}$/.test(s) || localeDecimal() === ",");
    s = decimalComma ? s.replace(",", ".") : /^[1-9]\d{0,2}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : "x";
  } else if (commas && hasDot) {
    // Both present: the last one is the decimal point.
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  }
  if (!s) return null;
  if (!/^\d*\.?\d*$/.test(s) || s === ".") return null;
  const [w = "0", f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt((f + "0".repeat(decimals)).slice(0, decimals) || "0");
}

/**
 * A price someone typed, read next to the market price. "1,234" could be 1234 or 1.234, and for a price the reading
 * nearer the market is the one meant (whatever the browser's locale says). Anything unambiguous reads as parseUnits.
 */
export function parsePriceUnits(input: string, decimals: number, near: number | null | undefined): bigint | null {
  const s = input.replace(/[\s$\u00a0]/g, "");
  if (near && near > 0 && /^[1-9]\d{0,2},\d{3}$/.test(s)) {
    const whole = s.replace(",", ""), dec = s.replace(",", ".");
    return parseUnits(Math.abs(Math.log(Number(whole) / near)) <= Math.abs(Math.log(Number(dec) / near)) ? whole : dec, decimals);
  }
  return parseUnits(input, decimals);
}

const grouped = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * An asset amount for display: "$420.00" for USDC, "12.5 ALEO" for credits.
 * Amounts too small for the usual precision are shown in full ("$0.0042", "0.00005 ALEO"), never as zero.
 */
export function formatAsset(units: bigint, asset: Asset, opts: { sign?: boolean } = {}): string {
  const neg = units < 0n;
  const abs = neg ? -units : units;
  const cent = 10n ** BigInt(Math.max(0, asset.decimals - 2));
  if (asset.usdPegged && (abs === 0n || abs >= cent / 2n)) return formatUsd(unitsToNumber(units, asset.decimals), opts);
  const [w, f = ""] = unitsToDecimal(abs, asset.decimals).split(".");
  if (asset.usdPegged) {
    // Sub-cent dust: "$0.0042" rather than "$0.00".
    const body = "$0." + f;
    return (neg ? MINUS : opts.sign ? "+" : "") + body;
  }
  let frac = f.slice(0, 4).replace(/0+$/, "");
  if (w === "0" && !frac && f) frac = f.replace(/0+$/, ""); // below 0.0001: show every digit
  const body = grouped(w) + (frac ? "." + frac : "") + " " + asset.label;
  if (neg && abs > 0n) return MINUS + body;
  if (opts.sign && abs > 0n) return "+" + body;
  return body;
}

/** Amount as it goes into the input field: "420.00" for USDC, "12.5" for ALEO. */
export function unitsForInput(units: bigint, asset: Asset): string {
  if (asset.usdPegged) {
    const [w, f = ""] = unitsToDecimal(units, asset.decimals).split(".");
    return w + "." + (f + "00").slice(0, Math.max(2, f.length));
  }
  return unitsToDecimal(units, asset.decimals);
}

/** "aleo1qx…7f3k" */
export function shortAddress(address: string): string {
  if (address.length <= 14) return address;
  return address.slice(0, 7) + "…" + address.slice(-4);
}

const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const timeFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Activity "When" column: "17:42" today, "Sep 23" before. */
export function formatWhen(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const n = new Date(now);
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? timeFmt.format(d) : dayFmt.format(d);
}

/** Row subtitle: "Just now", "3h ago", "Yesterday", "Sep 21". */
export function formatAgo(ts: number, now = Date.now()): string {
  const diff = now - ts;
  if (diff < 60_000) return "Just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  if (diff < 2 * 86_400_000) return "Yesterday";
  return dayFmt.format(new Date(ts));
}
