"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { accountActivity, type ReadAccount } from "@/lib/accountActivity";
import { useToast } from "./ToastProvider";

/** Mounted inside the account boundary. A cached balance is only the first paint. */
export function useAccountActivity(api: ReadAccount, ready: boolean, initial: bigint | null) {
  const toast = useToast();
  const [activity] = useState(() => accountActivity(api, toast, initial));
  const snapshot = useSyncExternalStore(activity.subscribe, activity.snapshot, activity.snapshot);
  useEffect(() => {
    if (!ready) return;
    const visibility = () => activity.enable(document.visibilityState === "visible");
    visibility();
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", visibility);
    return () => {
      activity.enable(false);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", visibility);
    };
  }, [ready, activity]);
  return useMemo(() => ({ ...snapshot, track: activity.track, refresh: activity.refresh }), [activity, snapshot]);
}
