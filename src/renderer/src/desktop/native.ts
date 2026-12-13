import { invoke } from "@tauri-apps/api/core";
import { listen as subscribe } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { DesktopApi } from "@shared/ipc";

declare global {
  interface Window { brokerage: DesktopApi }
}

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (reason) {
    const e = reason as { error?: string; status?: number; kind?: string };
    throw Object.assign(new Error(e?.error || String(reason)), { status: e?.status ?? 500, kind: e?.kind });
  }
}

// Install listeners before the first request. Even a very short feed or chat can
// send its first event before its invoke promise resolves.
const listeners = new Map<string, Set<(args: unknown[]) => void>>();
function listen<T extends unknown[]>(name: string, fn: (...args: T) => void) {
  const set = listeners.get(name)!;
  const handler = (args: unknown[]) => fn(...args as T);
  set.add(handler);
  return () => { set.delete(handler); };
}

const api: DesktopApi = {
  session: () => call("session"),
  onSession: fn => listen("session", fn),
  api: (path, init) => call("api", { path, init }),
  link: {
    start: () => call("link", { action: "start" }),
    open: () => call("link", { action: "open" }),
    cancel: () => call("link", { action: "cancel" }),
    disconnect: () => call("link", { action: "disconnect" }),
  },
  keys: {
    create: (venue, slot, expiry) => call("keys", { request: { action: "create", venue, slot, expiry } }),
    adopt: (venue, slot, key, expiry) => call("keys", { request: { action: "adopt", venue, slot, key, expiry } }),
    load: (venue, slot) => call("keys", { request: { action: "load", venue, slot } }),
    signTypedData: (venue, slot, typed) => call("keys", { request: { action: "signTypedData", venue, slot, typed } }),
    signLogin: (venue, slot, message) => call("keys", { request: { action: "signLogin", venue, slot, message } }),
    forget: (venue, slot) => call("keys", { request: { action: "forget", venue, slot } }),
  },
  ai: {
    providers: () => call("ai", { request: { action: "providers" } }),
    install: id => call("ai", { request: { action: "install", id } }),
    signIn: id => call("ai", { request: { action: "signIn", id } }),
    cancelSignIn: id => call("ai", { request: { action: "cancelSignIn", id } }),
    onProgress: fn => listen("ai-progress", fn),
    setKey: (id, key) => call("ai", { request: { action: "setKey", id, key } }),
    models: id => call("ai", { request: { action: "models", id } }),
    choose: choice => call("ai", { request: { action: "choose", choice } }),
    forAgent: agentId => call("ai", { request: { action: "forAgent", agentId } }),
    chooseForAgent: (agentId, choice) => call("ai", { request: { action: "chooseForAgent", agentId, choice } }),
  },
  chat: {
    send: (target, text, pictures) => call("chat", { request: { action: "send", target, text, pictures } }),
    resume: target => call("chat", { request: { action: "resume", target } }),
    answer: (target, callId, answer) => call("chat", { request: { action: "answer", target, callId, answer } }),
    live: (target, agentId) => call("chat", { request: { action: "live", target, agentId } }),
    stop: target => call("chat", { request: { action: "stop", target } }),
    fresh: agentId => call("chat", { request: { action: "fresh", agentId } }),
    onEvent: fn => listen("chat", fn),
  },
  routines: { status: () => call("routines") },
  stream: {
    open: path => call("stream_open", { path }),
    close: id => { void call("stream_close", { id }); },
    onChunk: fn => listen("stream", fn),
  },
  connectors: {
    list: () => call("connectors", { request: { action: "list" } }),
    catalog: () => call("connectors", { request: { action: "catalog" } }),
    add: input => call("connectors", { request: { action: "add", input } }),
    signIn: id => call("connectors", { request: { action: "signIn", id } }),
    cancelSignIn: id => call("connectors", { request: { action: "cancelSignIn", id } }),
    check: id => call("connectors", { request: { action: "check", id } }),
    setTrust: (id, trust) => call("connectors", { request: { action: "setTrust", id, trust } }),
    remove: id => call("connectors", { request: { action: "remove", id } }),
    forAgent: agentId => call("connectors", { request: { action: "forAgent", agentId } }),
    setForAgent: (agentId, ids) => call("connectors", { request: { action: "setForAgent", agentId, ids } }),
    onChange: fn => listen("connectors", fn),
  },
  browser: {
    state: () => call("browser", { action: "state" }),
    onState: fn => listen("browser-state", fn),
    picture: () => call("browser", { action: "picture" }),
    onPicture: fn => listen("browser-picture", fn),
    open: () => call("browser", { action: "open" }),
    close: () => call("browser", { action: "close" }),
    stop: () => call("browser", { action: "stop" }),
    place: rect => { void call("browser", { action: "place", rect }); },
    openOutside: () => call("browser", { action: "openOutside" }),
  },
  update: {
    state: () => call("update", { action: "state" }),
    onState: fn => listen("update", fn),
    check: () => call("update", { action: "check" }),
    download: () => call("update", { action: "download" }),
    install: () => call("update", { action: "install" }),
  },
  openExternal: url => call("open_external", { url }),
  setOnboarded: value => call("preference", { name: "onboarded", value }),
  setMock: value => call("preference", { name: "mock", value }),
  setNotify: value => call("preference", { name: "notify", value }),
  onNavigate: fn => listen("navigate", fn),
};

export async function connectNative() {
  window.brokerage = api;
  await Promise.all(["session", "ai-progress", "chat", "stream", "connectors", "browser-state", "browser-picture", "update", "navigate"].map(name => {
    listeners.set(name, new Set());
    return subscribe<unknown[]>(name, ({ payload }) => {
      for (const fn of listeners.get(name)!) fn(payload);
    });
  }));
  document.addEventListener("mousedown", event => {
    const el = event.target;
    if (event.button !== 0 || !(el instanceof HTMLElement) || getComputedStyle(el).getPropertyValue("--window-drag").trim() !== "drag") return;
    if (el.closest("a, button, input, textarea, select, [role=button], [contenteditable=true]")) return;
    if (event.detail === 2) void getCurrentWindow().toggleMaximize();
    else void getCurrentWindow().startDragging();
  });
  document.addEventListener("click", event => {
    const a = event.target instanceof Element && event.target.closest("a");
    if (a && !event.defaultPrevented && a.protocol === "https:" && a.origin !== location.origin) {
      event.preventDefault();
      void api.openExternal(a.href);
    }
  });
}
