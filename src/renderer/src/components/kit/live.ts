/**
 * Live Star Puffs: a faceless velvet plate with the face drawn over it, so the eyes can follow the pointer, look at
 * what's being typed, blink and change expression. One animation loop and one pointer for the whole page; each puff
 * is a small object bound to its own elements. Faces and their proportions are the mascot kit's (face.py).
 *
 * Motion is only ever on things already on screen: nothing here hides or reveals content.
 */

export type PuffMood = "idle" | "listen" | "happy" | "think";
type Eyes = "open" | "wide" | "blink" | "happy";
type Mouth = "smile" | "open" | "o";

export interface Point { x: number; y: number }

const now = () => performance.now();
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Where each plate's star face sits, in percent of its image (left, top, width, height), measured from the renders:
 * the cast, then the eight looks anyone can pick (their plates are the pick renders with the face taken off).
 */
export const FACE_BOX = {
  chief: [25.78, 37.5, 46.88, 42.97],
  scout: [26.56, 39.84, 46.09, 42.19],
  trader: [26.56, 39.84, 46.09, 42.19],
  tangerine: [26.95, 39.71, 45.31, 42.38],
  lime: [26.37, 39.52, 46.68, 42.58],
  jade: [26.76, 38.73, 45.9, 42.58],
  cyan: [27.15, 39.32, 45.12, 42.38],
  bubblegum: [26.56, 39.71, 46.29, 42.38],
  peach: [26.95, 40.69, 45.51, 41.6],
  sky: [27.15, 40.3, 45.31, 42.19],
  lilac: [26.95, 39.71, 45.7, 42.58],
} as const;
export type LiveWho = keyof typeof FACE_BOX;
export const isLiveWho = (v: string): v is LiveWho => v in FACE_BOX;
/** A puff's faceless plate: the cast's own, or a pick's. */
export const plateSrc = (who: LiveWho) => (who === "chief" || who === "scout" || who === "trader" ? `/puffs/plate-${who}-idle.webp` : `/puffs/plate-pick-${who}-idle.webp`);

/** The Chance star, for sparks. */
export const STAR = "M12 0C12.9 6.7 17.3 11.1 24 12C17.3 12.9 12.9 17.3 12 24C11.1 17.3 6.7 12.9 0 12C6.7 11.1 11.1 6.7 12 0Z";

/* ── the pointer, shared ── */

export const pointer = { x: 0, y: 0, at: -1e9 };
let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  const seen = (e: PointerEvent) => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.at = now(); };
  addEventListener("pointermove", seen, { passive: true });
  addEventListener("pointerdown", seen, { passive: true });
}
/** The pointer moved recently (ms). */
export const pointerFresh = (ms: number) => now() - pointer.at < ms;

/* ── one loop for every live thing on the page ── */

type FrameFn = (t: number, dt: number) => void;
const frames = new Set<FrameFn>();
let raf = 0;
let last = 0;
function tick(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  for (const f of frames) f(t, dt);
  raf = frames.size ? requestAnimationFrame(tick) : 0;
}
/** Run `fn` every frame until the returned function is called. */
export function onFrame(fn: FrameFn): () => void {
  listen();
  frames.add(fn);
  if (!raf) { last = now(); raf = requestAnimationFrame(tick); }
  return () => { frames.delete(fn); };
}

/* ── one puff ── */

export class LivePuff {
  readonly who: LiveWho;
  private readonly body: HTMLElement;
  private readonly faceBox: HTMLElement;
  private readonly svg: SVGSVGElement;
  private readonly look: SVGGElement;
  private readonly glints: SVGElement[];
  private readonly mouth: SVGGElement;
  private readonly cheeks: SVGGElement;
  private ex = 0; private ey = 0; private lean = 0; private y = 0; private vy = 0;
  private mood: PuffMood = "idle";
  private eyes: Eyes = "open"; private mouthKind: Mouth = "smile";
  private nextBlink = now() + rand(1200, 4200);
  private blinkUntil = 0;
  private flash: { eyes?: Eyes; mouth?: Mouth; until: number } | null = null;

  constructor(root: HTMLElement, who: LiveWho) {
    this.who = who;
    this.body = root.querySelector(".lp-body") as HTMLElement;
    this.faceBox = root.querySelector(".lp-face") as HTMLElement;
    this.svg = root.querySelector("svg") as SVGSVGElement;
    this.look = this.svg.querySelector(".look") as SVGGElement;
    this.glints = [...this.svg.querySelectorAll<SVGElement>(".glint")];
    this.mouth = this.svg.querySelector(".mouth") as SVGGElement;
    this.cheeks = this.svg.querySelector(".cheeks") as SVGGElement;
  }

  /** The middle of its face, on the page. */
  center(): Point {
    const r = this.faceBox.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height * 0.52 };
  }
  set(mood: PuffMood) { this.mood = mood; }
  /** A short expression, then back to its mood. */
  pulse(eyes: Eyes | null, mouth: Mouth | null, ms: number) {
    this.flash = { eyes: eyes ?? undefined, mouth: mouth ?? undefined, until: now() + ms };
  }
  hop(v = 150) { if (!reduced()) this.vy -= v; }

  private face() {
    const t = now();
    let eyes: Eyes = "open", mouth: Mouth = "smile";
    if (this.mood === "listen") eyes = "wide";
    if (this.mood === "happy") { eyes = "happy"; mouth = "open"; }
    if (this.mood === "think") mouth = "o";
    if (this.flash && t < this.flash.until) { eyes = this.flash.eyes ?? eyes; mouth = this.flash.mouth ?? mouth; }
    if (t > this.nextBlink && eyes !== "happy") {
      this.blinkUntil = t + 120;
      this.nextBlink = t + (Math.random() < 0.22 ? 260 : rand(2400, 5600));
    }
    if (t < this.blinkUntil && eyes !== "happy") eyes = "blink";
    if (eyes !== this.eyes) { this.svg.dataset.eyes = eyes; this.eyes = eyes; }
    if (mouth !== this.mouthKind) { this.svg.dataset.mouth = mouth; this.mouthKind = mouth; }
  }

  /** One frame: eyes toward `target` (as far as a star face allows), the body leaning after it, a springy hop. */
  step(dt: number, target: Point | null, leanAmount = 1) {
    const still = reduced();
    let tx = 0, ty = 0, tl = 0;
    if (target) {
      const c = this.center();
      const dx = target.x - c.x, dy = target.y - c.y;
      const d = Math.hypot(dx, dy) || 1;
      const m = clamp((d - 18) / 140, 0, 1);
      tx = (dx / d) * m * 3.6;
      ty = (dy / d) * m * 2.7;
      tl = clamp(dx / 420, -1, 1) * 5 * leanAmount;
    }
    const k = 1 - Math.exp(-dt * (still ? 30 : 16));
    this.ex += (tx - this.ex) * k;
    this.ey += (ty - this.ey) * k;
    this.lean += ((still ? 0 : tl) - this.lean) * (1 - Math.exp(-dt * 7));
    this.vy += (-320 * this.y - 20 * this.vy) * dt;
    this.y += this.vy * dt;
    const s = clamp(-this.vy * 0.00018, -0.04, 0.05);
    this.body.style.transform = `translateY(${this.y.toFixed(2)}px) rotate(${this.lean.toFixed(2)}deg) scale(${(1 - s * 0.6).toFixed(4)}, ${(1 + s).toFixed(4)})`;
    this.look.setAttribute("transform", `translate(${this.ex.toFixed(2)} ${this.ey.toFixed(2)})`);
    const g = `translate(${(-this.ex * 0.28).toFixed(2)} ${(-this.ey * 0.28).toFixed(2)})`;
    for (const el of this.glints) el.setAttribute("transform", g);
    this.mouth.setAttribute("transform", `translate(${(this.ex * 0.34).toFixed(2)} ${(this.ey * 0.3).toFixed(2)})`);
    this.cheeks.setAttribute("transform", `translate(${(this.ex * 0.16).toFixed(2)} ${(this.ey * 0.12).toFixed(2)})`);
    this.face();
  }
}

/* ── where the caret is, on the page ── */

const MIRRORED = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderLeftWidth", "boxSizing", "wordBreak", "overflowWrap"] as const;

export function caretPoint(ta: HTMLTextAreaElement): Point {
  const cs = getComputedStyle(ta);
  const m = document.createElement("div");
  for (const p of MIRRORED) m.style[p] = cs[p];
  m.style.position = "absolute"; m.style.visibility = "hidden"; m.style.whiteSpace = "pre-wrap"; m.style.width = `${ta.clientWidth}px`;
  m.textContent = ta.value.slice(0, ta.selectionStart ?? ta.value.length);
  const mark = document.createElement("span");
  mark.textContent = "​";
  m.appendChild(mark);
  document.body.appendChild(m);
  const r = ta.getBoundingClientRect();
  const x = r.left + mark.offsetLeft, y = r.top + mark.offsetTop - ta.scrollTop + mark.offsetHeight / 2;
  m.remove();
  return { x: clamp(x, r.left, r.right), y: clamp(y, r.top, r.bottom) };
}

/* ── sparks: the Chance star, thrown from one place to another ── */

function starEl(layer: HTMLElement): SVGSVGElement {
  const el = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  el.setAttribute("viewBox", "0 0 24 24");
  el.innerHTML = `<path d="${STAR}"/>`;
  layer.appendChild(el);
  return el;
}

/** Stars in the air at once, at most: fast typing throws plenty, never a flood. */
const MOST_STARS = 48;

const cubic = (p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
};
/** A throw that slows as it arrives; a higher `k` leaves the hand faster. */
const throwEase = (k: number) => (t: number) => 1 - Math.pow(1 - t, k);
const sign = () => (Math.random() < 0.5 ? -1 : 1);

interface Flight { duration: number; delay: number; size: number; spin: number; ease: (t: number) => number; land: number; twinkle: number }

/**
 * One star along `path` (0..1 to a point in the layer), sampled finely so the curve stays a curve: it grows out of
 * its start, flickers a little on the way, turns as it goes and shrinks to `land` of its size as it arrives.
 */
function fly(el: SVGSVGElement, path: (t: number) => Point, f: Flight): Animation {
  const n = 40, phase = rand(0, Math.PI * 2), frames: Keyframe[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, e = f.ease(t), p = path(e);
    const grow = Math.min(1, t / 0.12);
    const arrive = t > 0.68 ? 1 - ((t - 0.68) / 0.32) * (1 - f.land) : 1;
    const flicker = 1 + Math.sin(t * Math.PI * 2 * f.twinkle + phase) * 0.16;
    frames.push({
      transform: `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) rotate(${(f.spin * e).toFixed(1)}deg) scale(${(f.size * grow * arrive * flicker).toFixed(3)})`,
      opacity: t < 0.8 ? 1 : 1 - (t - 0.8) / 0.2,
      offset: t,
    });
  }
  return el.animate(frames, { duration: f.duration, delay: f.delay, easing: "linear", fill: "backwards" });
}

const crowded = (layer: HTMLElement) => layer.childElementCount >= MOST_STARS;

/**
 * A star flown from `from` to `to` (page coordinates) on a curve of its own: tossed up, bowed to one side by a random
 * amount (now and then into an S), with a flutter across the path that dies away at both ends. Resolves when it lands.
 */
export function spark(layer: HTMLElement, from: Point, to: Point, delay = 0, size = 1): Promise<void> {
  if (reduced() || crowded(layer)) return Promise.resolve();
  const box = layer.getBoundingClientRect();
  const el = starEl(layer);
  const p0 = { x: from.x - box.left + rand(-3, 3), y: from.y - box.top + rand(-3, 3) };
  const p3 = { x: to.x - box.left + rand(-7, 7), y: to.y - box.top + rand(-6, 6) };
  const dx = p3.x - p0.x, dy = p3.y - p0.y, d = Math.hypot(dx, dy) || 1;
  const nx = -dy / d, ny = dx / d;
  const bow = sign() * rand(0.14, 0.62) * d;
  const back = Math.random() < 0.24 ? -rand(0.25, 0.9) : rand(0.35, 1.15);
  const p1 = { x: p0.x + dx * rand(0.04, 0.4) + nx * bow, y: p0.y + dy * rand(0.04, 0.4) + ny * bow - rand(8, 56) };
  const p2 = { x: p0.x + dx * rand(0.55, 0.95) + nx * bow * back, y: p0.y + dy * rand(0.55, 0.95) + ny * bow * back - rand(0, 34) };
  const amp = Math.random() < 0.35 ? 0 : rand(2, 11), freq = rand(0.8, 2.8), ph = rand(0, Math.PI * 2);
  const path = (t: number) => {
    const p = cubic(p0, p1, p2, p3, t);
    const w = Math.sin(t * Math.PI * 2 * freq + ph) * amp * Math.sin(Math.PI * t);
    return { x: p.x + nx * w, y: p.y + ny * w };
  };
  const a = fly(el, path, {
    duration: rand(640, 1280) * clamp(0.78 + d / 760, 0.85, 1.35),
    delay, size, spin: sign() * rand(80, 460), ease: throwEase(rand(1.5, 3.3)), land: rand(0.12, 0.45), twinkle: rand(0.8, 3.6),
  });
  return a.finished.then(() => el.remove(), () => el.remove());
}

/** A star that wanders off from `from` on a lazy curve and fades out in the air, landing nowhere. */
export function drift(layer: HTMLElement, from: Point, delay = 0) {
  if (reduced() || crowded(layer)) return;
  const box = layer.getBoundingClientRect();
  const el = starEl(layer);
  const p0 = { x: from.x - box.left, y: from.y - box.top };
  const ang = -Math.PI / 2 + rand(-1.25, 1.25), dist = rand(50, 150);
  const p3 = { x: p0.x + Math.cos(ang) * dist, y: p0.y + Math.sin(ang) * dist };
  const curl = sign() * rand(0.25, 0.8) * dist;
  const p1 = { x: p0.x + Math.cos(ang) * dist * 0.3 - Math.sin(ang) * curl, y: p0.y + Math.sin(ang) * dist * 0.3 + Math.cos(ang) * curl };
  const p2 = { x: p0.x + Math.cos(ang) * dist * 0.8 + Math.sin(ang) * curl * 0.5, y: p0.y + Math.sin(ang) * dist * 0.8 - Math.cos(ang) * curl * 0.5 };
  fly(el, (t) => cubic(p0, p1, p2, p3, t), {
    duration: rand(900, 1600), delay, size: rand(0.4, 0.85), spin: sign() * rand(60, 300), ease: throwEase(rand(1.3, 2.2)), land: rand(0, 0.25), twinkle: rand(1.5, 4.5),
  }).finished.then(() => el.remove(), () => el.remove());
}

/** Stars bursting from one point, each curling away on its own path. */
export function burst(layer: HTMLElement, from: Point, n = 10) {
  if (reduced()) return;
  const box = layer.getBoundingClientRect();
  const p0 = { x: from.x - box.left, y: from.y - box.top };
  for (let i = 0; i < n; i++) {
    const el = starEl(layer);
    const ang = (i / n) * Math.PI * 2 + rand(-0.5, 0.5), dist = rand(28, 100);
    const p2 = { x: p0.x + Math.cos(ang) * dist, y: p0.y + Math.sin(ang) * dist + rand(-8, 18) };
    const curl = sign() * rand(0.15, 0.7) * dist;
    const mid = { x: p0.x + Math.cos(ang) * dist * 0.55 - Math.sin(ang) * curl, y: p0.y + Math.sin(ang) * dist * 0.55 + Math.cos(ang) * curl };
    const path = (t: number) => {
      const u = 1 - t;
      return { x: u * u * p0.x + 2 * u * t * mid.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * mid.y + t * t * p2.y };
    };
    fly(el, path, {
      duration: rand(500, 1000), delay: rand(0, 110), size: rand(0.5, 1.2), spin: sign() * rand(90, 380), ease: throwEase(rand(2, 3.8)), land: rand(0, 0.3), twinkle: rand(1, 4),
    }).finished.then(() => el.remove(), () => el.remove());
  }
}
