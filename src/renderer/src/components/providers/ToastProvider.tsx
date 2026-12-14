"use client";

/**
 * Toasts: a puff, a short title and one line, bottom centre. They rise in on their own (content is visible from the
 * first frame; only the position moves) and leave after a few seconds.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { IconClose } from "@/components/kit/house-icons";
import { Puff, type Who } from "@/components/kit/Puff";

export interface ToastInput { who?: Who; pose?: string; mark?: ReactNode; title: string; body?: string }
type Toast = ToastInput & { id: number };

const Ctx = createContext<((t: ToastInput) => void) | null>(null);

export function useToast() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useToast outside ToastProvider");
  return c;
}

function ToastItem({ toast, remove }: { toast: Toast; remove: (id: number) => void }) {
  const [leaving, setLeaving] = useState(false);
  const { id, who, pose, title, body } = toast;
  useEffect(() => {
    const timer = leaving ? setTimeout(() => remove(id), 320) : setTimeout(() => setLeaving(true), 5200);
    return () => clearTimeout(timer);
  }, [id, leaving, remove]);

  return (
    <div className={`toast toast-in${leaving ? " is-leaving" : ""}`} inert={leaving}>
      {toast.mark ?? <Puff who={!who || who === "privacy" ? "guide" : who} pose={pose} size={40} />}
      <span className="toast-copy">
        <b>{title}</b>
        {body && <span>{body}</span>}
      </span>
      <button type="button" className="icon-btn toast-close" aria-label={`Dismiss ${title}`} title="Dismiss" onClick={() => setLeaving(true)}>
        <IconClose size={18} />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const next = useRef(1);
  const push = useCallback((t: ToastInput) => {
    const id = next.current++;
    setList((l) => [...l.slice(-2), { ...t, id }]);
  }, []);
  const remove = useCallback((id: number) => setList((l) => l.filter((x) => x.id !== id)), []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite" aria-atomic="false">
        {list.map((t) => <ToastItem key={t.id} toast={t} remove={remove} />)}
      </div>
    </Ctx.Provider>
  );
}
