/**
 * Signing this computer out of the account, asked once: its agents and chats stay in Brokerage. Settings, the
 * sidebar and its menu all open the same question.
 */
import { useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { useBunker } from "@/components/providers/BunkerProvider";

export function SignOutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const b = useBunker();
  const [leaving, setLeaving] = useState(false);
  const out = () => {
    setLeaving(true);
    void b.logout().finally(() => { setLeaving(false); onClose(); });
  };
  return (
    <Dialog open={open} onClose={onClose} title="Sign out on this computer?" line="Your agents and chats stay in Brokerage.">
      <div className="actions">
        <button type="button" className="text-action is-quiet" disabled={leaving} onClick={onClose}>Stay signed in</button>
        <button type="button" className="pill pill-ink" disabled={leaving} aria-busy={leaving || undefined} onClick={out}>
          {leaving ? <span className="spin" aria-hidden /> : null}Sign out
        </button>
      </div>
    </Dialog>
  );
}
