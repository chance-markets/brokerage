/**
 * PostHog in the desktop app: started once the session says it may run (a packaged app on the real server, never a
 * stand-in or a walkthrough), straight to PostHog's US host, with nothing loaded from anywhere else: no scripts, so
 * no session replays or error capture here. It loads once the window has settled (src/lib/analytics.ts), so it never
 * holds up the first screen. Events are the shared ones, marked as the app's.
 */
import { startAnalytics as start } from "@/lib/analytics";

let started = false;

export function startAnalytics(): void {
  if (started) return;
  started = true;
  start({
    api_host: "https://us.i.posthog.com",
    defaults: "2026-08-30",
    person_profiles: "identified_only",
    persistence: "localStorage",
    mask_all_text: true,
    mask_all_element_attributes: true,
    disable_session_recording: true,
    disable_external_dependency_loading: true,
    capture_exceptions: false,
    // Every event says it came from the desktop app (the site's say "web"), the first included, so any chart can be
    // filtered or broken down by `app`.
    before_send: (e) => (e ? { ...e, properties: { ...e.properties, app: "desktop", platform: navigator.platform } } : e),
  });
}
