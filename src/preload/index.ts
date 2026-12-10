/**
 * The only thing the window can reach: a typed bridge to the main process. No Node, no tokens, no keys.
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { AiChoice, BrowserRect, BrowserState, ChatEvent, ChatTarget, ConnectorView, DesktopApi, Session, SignInProgress, UpdateState } from "../shared/ipc";
import type { ProviderId } from "../shared/contract";

type Out<T> = { ok: true; data: T } | { ok: false; error: string; status: number; kind?: string };

/** Errors cross as values, so their words, status and kind arrive intact. */
async function unwrap<T>(p: Promise<Out<T>>): Promise<T> {
  const r = await p;
  if (r.ok) return r.data;
  throw Object.assign(new Error(r.error), { status: r.status, kind: r.kind });
}

const listen = <A extends unknown[]>(channel: string, fn: (...a: A) => void) => {
  const h = (_e: IpcRendererEvent, ...a: unknown[]) => fn(...(a as A));
  ipcRenderer.on(channel, h);
  return () => { ipcRenderer.off(channel, h); };
};

const api: DesktopApi = {
  session: () => ipcRenderer.invoke("session"),
  onSession: (fn) => listen<[Session]>("session", fn),
  api: (path, init) => unwrap(ipcRenderer.invoke("api", path, init)),
  link: {
    start: () => unwrap(ipcRenderer.invoke("link.start")),
    open: () => ipcRenderer.invoke("link.open"),
    cancel: () => ipcRenderer.invoke("link.cancel"),
    disconnect: () => ipcRenderer.invoke("link.disconnect"),
  },
  keys: {
    create: (venue, slot, expiry) => unwrap(ipcRenderer.invoke("keys.create", venue, slot, expiry)),
    adopt: (venue, slot, key, expiry) => unwrap(ipcRenderer.invoke("keys.adopt", venue, slot, key, expiry)),
    load: (venue, slot) => unwrap(ipcRenderer.invoke("keys.load", venue, slot)),
    signTypedData: (venue, slot, typed) => unwrap(ipcRenderer.invoke("keys.signTypedData", venue, slot, typed)),
    signLogin: (venue, slot, message) => unwrap(ipcRenderer.invoke("keys.signLogin", venue, slot, message)),
    forget: (venue, slot) => unwrap(ipcRenderer.invoke("keys.forget", venue, slot)),
  },
  ai: {
    providers: () => ipcRenderer.invoke("ai.providers"),
    install: (id: ProviderId) => ipcRenderer.invoke("ai.install", id),
    signIn: (id: ProviderId) => ipcRenderer.invoke("ai.signIn", id),
    cancelSignIn: (id: ProviderId) => ipcRenderer.invoke("ai.cancelSignIn", id),
    onProgress: (fn) => listen<[ProviderId, SignInProgress]>("ai.progress", fn),
    setKey: (id: ProviderId, key: string | null) => ipcRenderer.invoke("ai.setKey", id, key),
    models: (id: ProviderId) => ipcRenderer.invoke("ai.models", id),
    choose: (choice: AiChoice) => ipcRenderer.invoke("ai.choose", choice),
    forAgent: (agentId: string) => ipcRenderer.invoke("ai.forAgent", agentId),
    chooseForAgent: (agentId: string, choice: AiChoice | null) => ipcRenderer.invoke("ai.chooseForAgent", agentId, choice),
  },
  chat: {
    send: (target: ChatTarget, text, pictures) => ipcRenderer.invoke("chat.send", target, text, pictures),
    resume: (target: ChatTarget) => ipcRenderer.invoke("chat.resume", target),
    answer: (target: ChatTarget, callId, a) => ipcRenderer.invoke("chat.answer", target, callId, a),
    live: (target: ChatTarget, agentId) => ipcRenderer.invoke("chat.live", target, agentId),
    stop: (target: ChatTarget) => ipcRenderer.invoke("chat.stop", target),
    fresh: (agentId) => ipcRenderer.invoke("chat.fresh", agentId),
    onEvent: (fn) => listen<[string, ChatEvent]>("chat", fn),
  },
  routines: { status: () => ipcRenderer.invoke("routines.status") },
  stream: {
    open: (path) => ipcRenderer.invoke("stream.open", path),
    close: (id) => { void ipcRenderer.invoke("stream.close", id); },
    onChunk: (fn) => listen<[number, string | null]>("stream", fn),
  },
  connectors: {
    list: () => ipcRenderer.invoke("connectors.list"),
    catalog: () => ipcRenderer.invoke("connectors.catalog"),
    add: (input) => unwrap(ipcRenderer.invoke("connectors.add", input)),
    signIn: (id) => unwrap(ipcRenderer.invoke("connectors.signIn", id)),
    cancelSignIn: (id) => ipcRenderer.invoke("connectors.cancelSignIn", id),
    check: (id) => unwrap(ipcRenderer.invoke("connectors.check", id)),
    setTrust: (id, trust) => unwrap(ipcRenderer.invoke("connectors.setTrust", id, trust)),
    remove: (id) => unwrap(ipcRenderer.invoke("connectors.remove", id)),
    forAgent: (agentId) => ipcRenderer.invoke("connectors.forAgent", agentId),
    setForAgent: (agentId, ids) => ipcRenderer.invoke("connectors.setForAgent", agentId, ids),
    onChange: (fn) => listen<[ConnectorView[]]>("connectors", fn),
  },
  browser: {
    state: () => ipcRenderer.invoke("browser.state"),
    onState: (fn) => listen<[BrowserState]>("browser.state", fn),
    picture: () => ipcRenderer.invoke("browser.picture"),
    onPicture: (fn) => listen<[string | null]>("browser.picture", fn),
    open: () => ipcRenderer.invoke("browser.open"),
    close: () => ipcRenderer.invoke("browser.close"),
    stop: () => ipcRenderer.invoke("browser.stop"),
    place: (rect: BrowserRect | null) => { ipcRenderer.send("browser.place", rect); },
    openOutside: () => ipcRenderer.invoke("browser.openOutside"),
  },
  update: {
    state: () => ipcRenderer.invoke("update.state"),
    onState: (fn) => listen<[UpdateState]>("update", fn),
    check: () => ipcRenderer.invoke("update.check"),
    download: () => ipcRenderer.invoke("update.download"),
    install: () => ipcRenderer.invoke("update.install"),
  },
  openExternal: (url) => ipcRenderer.invoke("openExternal", url),
  setOnboarded: (done) => ipcRenderer.invoke("setOnboarded", done),
  setMock: (on) => ipcRenderer.invoke("setMock", on),
  setNotify: (on) => ipcRenderer.invoke("setNotify", on),
  onNavigate: (fn) => listen<[string]>("navigate", fn),
};

contextBridge.exposeInMainWorld("brokerage", api);
