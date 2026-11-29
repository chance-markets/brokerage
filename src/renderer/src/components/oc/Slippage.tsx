"use client";

/** How far a trade's price may move: the setting beside a ticket's title, and the panel that changes it. */
import { useCallback, useId, useRef, useState } from "react";
import { IconSettings } from "@/components/kit/house-icons";
import { Popover } from "@/components/kit/Popover";
import { Tabs } from "@/components/kit/Tabs";
import { cx } from "@/lib/cx";
import { SLIPPAGE, slippageText } from "@/lib/spot";

/* ── how far the price may move ── */

/**
 * How far a price may move: the choices offered and the bounds of one typed in (the kit's defaults unless given). With
 * `auto`, a 0 among the choices is Auto, which picks each trade's own.
 */
export interface SlippageLimits { presets: readonly number[]; min: number; max: number; auto?: boolean }

/** A choice as it reads. */
const choiceText = (bps: number, limits: SlippageLimits) => (limits.auto && bps === 0 ? "Auto" : slippageText(bps));

/**
 * How far the price may move, beside a ticket's title: the setting, and the way to change it. On Auto it says what Auto
 * picked for the trade being priced (`picked`), once it's known.
 */
export function SlippageButton({ value, onChange, limits = SLIPPAGE, picked = null }: { value: number; onChange: (bps: number) => void; limits?: SlippageLimits; picked?: number | null }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const auto = !!limits.auto && value === 0;
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) btn.current?.focus();
  }, []);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="sw-set"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={auto ? `Price can move: Auto${picked != null ? `, up to ${slippageText(picked)}` : ""}. Change` : `Price can move up to ${slippageText(value)}. Change`}
        onClick={() => setOpen((o) => !o)}
      >
        <IconSettings />
        <span>{auto ? (picked != null ? `Auto ${slippageText(picked)}` : "Auto") : slippageText(value)}</span>
      </button>
      <Popover anchor={btn} open={open} onClose={close} width={300} align="right" label="Price settings">
        <SlippagePanel value={value} onChange={onChange} limits={limits} />
      </Popover>
    </>
  );
}

/** Percent typed with at most two decimals, as basis points, or null when it's outside the limits. */
const typedBps = (s: string, limits: SlippageLimits): number | null => {
  const t = s.trim().replace(",", ".");
  if (!/^\d{0,2}(?:\.\d{1,2})?$/.test(t) || !t || t === ".") return null;
  const bps = Math.round(Number(t) * 100);
  return Number.isInteger(bps) && bps >= limits.min && bps <= limits.max ? bps : null;
};

function SlippagePanel({ value, onChange, limits }: { value: number; onChange: (bps: number) => void; limits: SlippageLimits }) {
  const id = useId();
  const presets = limits.presets.map((bps) => ({ value: String(bps), label: choiceText(bps, limits) }));
  const preset = limits.presets.includes(value) ? String(value) : "";
  const [custom, setCustom] = useState(preset ? "" : String(value / 100));
  const bad = custom.trim() !== "" && typedBps(custom, limits) == null;
  return (
    <div className="sw-slip">
      <span className="t-label" id={`${id}-label`}>Price can move up to</span>
      <Tabs value={preset} options={presets} onChange={(v) => { setCustom(""); onChange(Number(v)); }} label="Price can move up to" size="sm" fill />
      <label className={cx("tk-money", "is-sm", "sw-custom", bad && "is-oops")}>
        <input
          inputMode="decimal"
          placeholder="Your own"
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            const bps = typedBps(e.target.value, limits);
            if (bps != null) onChange(bps);
          }}
          aria-label="Your own, in percent"
          aria-invalid={bad || undefined}
          autoComplete="off"
        />
        <span className="tk-unit" aria-hidden>%</span>
      </label>
      {bad ? <p className="field-note is-oops sw-slip-note" role="alert">From {slippageText(limits.min)} to {slippageText(limits.max)}.</p> : null}
    </div>
  );
}
