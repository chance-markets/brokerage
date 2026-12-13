"use client";

import { useState } from "react";
import { parseLimit } from "@/harness/limits";

type Amount = number | null;
const message = "Enter $0.01 to $1,000,000 with up to two decimals, or clear for no limit.";

/** Preserve incomplete input while typing. A malformed edit never clears a saved limit. */
export function LimitInput({ value, onChange, onCommit }: {
  value: Amount;
  onChange?: (amount: Amount) => void;
  onCommit?: (amount: Amount) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const invalid = draft !== null && parseLimit(draft) === undefined;
  return (
    <>
      <span className="money-in"><span aria-hidden="true">$</span>
        <input className="input" inputMode="decimal" placeholder="No limit" value={draft ?? value ?? ""}
          aria-invalid={invalid || undefined}
          onChange={(e) => {
            const text = e.currentTarget.value;
            setDraft(text);
            const next = parseLimit(text);
            e.currentTarget.setCustomValidity(next === undefined ? message : "");
            if (next !== undefined) onChange?.(next);
          }}
          onBlur={(e) => {
            const next = parseLimit(e.currentTarget.value);
            if (next === undefined) return;
            setDraft(null);
            if (next !== value) onCommit?.(next);
          }} />
      </span>
      {invalid ? <span className="form-error" role="alert">{message}</span> : null}
    </>
  );
}
