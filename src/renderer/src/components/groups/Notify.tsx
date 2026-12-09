"use client";

import { useCallback, useEffect, useState } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import { inDesktop } from "./useGroups";

const WORKER = "/push-sw.js";

function keyBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type PingState = "unsupported" | "unknown" | "off" | "on" | "blocked";

/**
 * This browser's notifications for Groups' daily ping: on only when the person turns them on here (the browser asks
 * them first). The desktop app tells them itself, so it has none of this.
 */
export function useBrowserPings() {
  const { api } = useBunker();
  const supported = typeof window !== "undefined" && !inDesktop() && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const [state, setState] = useState<PingState>(supported ? "unknown" : "unsupported");
  useEffect(() => {
    if (!supported) return;
    if (Notification.permission === "denied") { setState("blocked"); return; }
    navigator.serviceWorker.getRegistration(WORKER)
      .then((reg) => reg?.pushManager.getSubscription())
      .then((sub) => setState(sub ? "on" : "off"), () => setState("off"));
  }, [supported]);

  const turnOn = useCallback(async () => {
    const { key } = await api<{ key: string | null }>("/api/push");
    if (!key) throw new Error("Browser notifications aren't on in Brokerage yet.");
    const asked = await Notification.requestPermission();
    if (asked !== "granted") { setState(asked === "denied" ? "blocked" : "off"); return; }
    const reg = await navigator.serviceWorker.register(WORKER);
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
    await api("/api/push", { body: { subscription: sub.toJSON() } });
    setState("on");
  }, [api]);

  const turnOff = useCallback(async () => {
    const reg = await navigator.serviceWorker.getRegistration(WORKER);
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api("/api/push", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe().catch(() => false);
    }
    setState("off");
  }, [api]);

  return { state, turnOn, turnOff };
}
