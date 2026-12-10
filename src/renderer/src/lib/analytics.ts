/**
 * Product analytics (PostHog): what people do in Brokerage, never what they have or write. PostHog isn't part of what
 * a page needs to show, so it loads once the page has settled (after the window's load, when the browser is idle):
 * started from src/instrumentation-client.ts on the site and from the desktop app's window. Events from before then
 * wait and go once it's up; where it never starts (local development), these do nothing.
 *
 * Events carry a few plain properties only: never an amount of anyone's money, an address, a token they hold or the
 * words of a chat.
 */
import type { PostHog, PostHogConfig } from "posthog-js";

/** Brokerage's PostHog project (US). The token is public by design: it can only send events in. */
export const POSTHOG_TOKEN = "phc_DkdHTcFy4MmvhEbyCYdtAXGNac6gR2YW7dkDKKoscrWN";

let ph: PostHog | null = null;
let starting = false;
/** What was asked of PostHog before it was up, in order (a short list: it's only ever the first seconds). */
const waiting: ((p: PostHog) => void)[] = [];

/** Load PostHog and start it, once the page has settled. */
export function startAnalytics(config: Partial<PostHogConfig>): void {
  if (starting || typeof window === "undefined") return;
  starting = true;
  const go = () => {
    void import("posthog-js").then(({ default: p }) => {
      p.init(POSTHOG_TOKEN, config);
      ph = p;
      for (const fn of waiting.splice(0)) {
        try { fn(p); } catch { /* analytics never gets in the way */ }
      }
    }, () => { /* blocked or offline: nothing is sent */ });
  };
  const idle = () => {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(go, { timeout: 4_000 });
    else setTimeout(go, 1_500);
  };
  if (document.readyState === "complete") idle();
  else window.addEventListener("load", idle, { once: true });
}

/** Do it with PostHog: now if it's up, once it is if it's on its way, never where it doesn't start. */
function withPostHog(fn: (p: PostHog) => void): void {
  if (ph) {
    try { fn(ph); } catch { /* analytics never gets in the way */ }
    return;
  }
  if (starting && waiting.length < 100) waiting.push(fn);
}

export function track(event: string, props?: Record<string, string | number | boolean | null>): void {
  withPostHog((p) => p.capture(event, props));
}

/** The signed-in account, by its sign-in id (never an email), so a person's events read as one. */
export function identify(userId: string, props?: Record<string, string | boolean>): void {
  withPostHog((p) => { if (p.get_distinct_id() !== userId) p.identify(userId, props); });
}

/**
 * Whether this device shares usage data: yes unless the person turned it off here. PostHog keeps that choice on the
 * device, so it reads the same before PostHog has loaded.
 */
export function sharing(): boolean {
  try {
    if (ph) return !ph.has_opted_out_capturing();
    return typeof window === "undefined" || window.localStorage.getItem(`__ph_opt_in_out_${POSTHOG_TOKEN}`) !== "0";
  } catch {
    return true;
  }
}

/** The person's choice for this device: share usage data, or send nothing from now on. */
export function setSharing(yes: boolean): void {
  withPostHog((p) => {
    if (yes) p.opt_in_capturing();
    else p.opt_out_capturing();
  });
}

/** Signed out: the next events are no one's. */
export function forget(): void {
  withPostHog((p) => p.reset());
}
