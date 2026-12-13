/**
 * Calls to Chance Brokerage, as this computer: its token on every call after the link, the server's words for any
 * refusal. A 401 of kind "device" means the computer was disconnected (from the site, or it signed out): it goes back
 * to signing in. Any other refusal, a 401 included, is only that call's. In mock mode a stand-in server answers
 * instead (development).
 */
import { priceFeed } from "@shared/harness/markets";
import { app } from "electron";
import { mockFeed, mockRequest } from "./mock";
import { secrets, store } from "./store";

export class ApiFail extends Error {
  constructor(message: string, readonly status: number, readonly kind?: string) {
    super(message);
    this.name = "ApiFail";
  }
}

let onSignedOut: () => void = () => {};
export function whenSignedOut(fn: () => void): void {
  onSignedOut = fn;
}

export interface RequestInit2 { method?: string; body?: unknown; auth?: boolean; timeoutMs?: number }

/** A route's full address on Brokerage: never anywhere else, and never outside its /api/ routes once it's read. */
function routeUrl(path: string): URL {
  const base = new URL(store.get().server);
  const url = new URL(path, base);
  if (!path.startsWith("/api/") || url.origin !== base.origin || !url.pathname.startsWith("/api/")) throw new ApiFail("That isn't one of Brokerage's routes.", 400);
  return url;
}

/** Only a reply to the current token may reach a caller or disconnect this computer. */
function checkSession(token: string | null) {
  if (token && token !== secrets.token()) throw new ApiFail("The connected account changed.", 409, "session-changed");
}

export async function request<T>(path: string, init: RequestInit2 = {}): Promise<T> {
  const url = routeUrl(path);
  const method = init.method ?? (init.body !== undefined ? "POST" : "GET");
  const token = init.auth === false ? null : secrets.token();
  if (init.auth !== false && !token) throw new ApiFail("Sign in first.", 401, "signed-out");
  if (store.get().mock) {
    const r = await mockRequest(path, method, init.body, token);
    checkSession(token);
    const j = r.json as { error?: string; kind?: string };
    if (r.status === 401 && j.kind === "device" && init.auth !== false) {
      onSignedOut();
      throw new ApiFail("This computer was disconnected from your account. Connect it again.", 401, "signed-out");
    }
    if (r.status >= 400) throw new ApiFail(String(j.error ?? "Something went wrong."), r.status, j.kind);
    return r.json as T;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: {
        "content-type": "application/json",
        "user-agent": `ChanceBrokerageDesktop/${app.getVersion()} (${process.platform})`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(init.timeoutMs ?? 60_000),
    });
  } catch {
    throw new ApiFail("Couldn't reach Brokerage. Check your connection.", 0, "offline");
  }
  const j = (await res.json().catch(() => ({}))) as { error?: string; kind?: string };
  checkSession(token);
  if (res.status === 401 && j.kind === "device" && init.auth !== false) {
    onSignedOut();
    throw new ApiFail(j.error || "This computer was disconnected from your account. Connect it again.", 401, "signed-out");
  }
  if (!res.ok) throw new ApiFail(j.error || "Something went wrong. Try again.", res.status, j.kind);
  return j as T;
}

/**
 * One of the account's live feeds (server-sent events), opened as this computer: the response, to be read as it
 * arrives. A refusal throws, in the server's words. In mock mode the stand-in streams made-up prices.
 */
export async function openFeed(path: string, signal: AbortSignal): Promise<Response> {
  const url = routeUrl(path);
  const token = secrets.token();
  if (!priceFeed(path)) throw new ApiFail("That feed isn’t available.", 403);
  if (store.get().mock) {
    const feed = mockFeed(path, signal);
    if (!feed) throw new ApiFail("The stand-in server has no such feed.", 404);
    return feed;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        accept: "text/event-stream",
        "user-agent": `ChanceBrokerageDesktop/${app.getVersion()} (${process.platform})`,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal,
    });
  } catch {
    throw new ApiFail("Couldn't reach Brokerage. Check your connection.", 0, "offline");
  }
  if (!res.ok || !res.body) {
    const j = (await res.json().catch(() => ({}))) as { error?: string; kind?: string };
    checkSession(token);
    if (token && res.status === 401 && j.kind === "device") {
      onSignedOut();
      throw new ApiFail(j.error || "This computer was disconnected from your account. Connect it again.", 401, "signed-out");
    }
    throw new ApiFail(j.error || "Something went wrong. Try again.", res.status || 502, j.kind);
  }
  return res;
}
