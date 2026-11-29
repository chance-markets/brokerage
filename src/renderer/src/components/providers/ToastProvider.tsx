"use client";

/**
 * Toasts: a puff, a short title and one line, bottom centre. They rise in on their own (content is visible from the
 * first frame; only the position moves) and leave after a few seconds.
 */
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Puff, type Who } from "@/components/kit/Puff";

export interface ToastInput { who?: Who; pose?: string; title: string; body?: string }
type Toast = ToastInput & { id: number; leaving?: boolean };

const Ctx = createContext<((t: ToastInput) => void) | null>(null);

export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useToast outside ToastProvider");
  return c;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(1);
  const push = useCallback((t: ToastInput) => {
    const id = next.current++;
    setList((l) => [...l.slice(-2), { ...t, id }]);
    setTimeout(() => setList((l) => l.map((x) => (x.id === id ? { ...x, leaving: true } : x))), 5200);
    setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 5600);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {list.map((t) => (
          <div key={t.id} className={`toast toast-in${t.leaving ? " is-leaving" : ""}`}>
            <Puff who={t.who ?? "privacy"} pose={t.pose} size={40} />
            <span>
              <b>{t.title}</b>
              {t.body ? <span>{t.body}</span> : null}
            </span>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
