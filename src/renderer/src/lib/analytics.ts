/**
 * Product analytics (PostHog): what people do in Brokerage, never what they have or write. PostHog starts once, in
 * src/instrumentation-client.ts on the site and in the desktop app's window; before that, or where it never starts
 * (local development), these do nothing.
 *
 * Events carry a few plain properties only: never an amount of anyone's money, an address, a token they hold or the
 * words of a chat.
 */
import posthog from "posthog-js";

/** Brokerage's PostHog project (US). The token is public by design: it can only send events in. */
export const POSTHOG_TOKEN = "phc_DkdHTcFy4MmvhEbyCYdtAXGNac6gR2YW7dkDKKoscrWN";

const on = () => typeof window !== "undefined" && !!(posthog as unknown as { __loaded?: boolean }).__loaded;

export function track(event: string, props?: Record<string, string | number | boolean | null>): void {
  try {
    if (on()) posthog.capture(event, props);
  } catch {
    // Analytics never gets in the way.
  }
}

/** The signed-in account, by its sign-in id (never an email), so a person's events read as one. */
export function identify(userId: string, props?: Record<string, string | boolean>): void {
  try {
    if (on() && posthog.get_distinct_id() !== userId) posthog.identify(userId, props);
  } catch {}
}

/** Whether this device shares usage data: yes unless the person turned it off here (PostHog keeps that choice). */
export function sharing(): boolean {
  try {
    return !on() || !posthog.has_opted_out_capturing();
  } catch {
    return true;
  }
}

/** The person's choice for this device: share usage data, or send nothing from now on. */
export function setSharing(yes: boolean): void {
  try {
    if (!on()) return;
    if (yes) posthog.opt_in_capturing();
    else posthog.opt_out_capturing();
  } catch {}
}

/** Signed out: the next events are no one's. */
export function forget(): void {
  try {
    if (on()) posthog.reset();
  } catch {}
}
