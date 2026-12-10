"use client";

/**
 * Your agents' AI, in Settings, as rows for its groups: the Stars they think on (the free ones as a meter, with buying
 * more, the page's one black button while they run low) and the way to Plans and usage, where the ways to run the
 * team compare and what the Stars paid for shows day by day; then the model (GLM 5.3, unless bought Stars pay for
 * another of OpenRouter's). The same rows in the desktop app, signed in.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconCheck, IconNext } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { starCount, starsOf, type UsageView } from "@/lib/harness";
import { FreeMeter, Stars, TopUp, useCredits } from "./Credits";

interface ModelOption { id: string; name: string; maker: string; cost: 1 | 2 | 3 | 4 | null; pictures: boolean; default: boolean }
/** The pick, the list, what free Stars think with, and whether bought Stars let another think now. */
export interface ModelsView { model: string; models: ModelOption[]; free?: string; bought?: boolean }

/** The model thinking now: the pick while bought Stars pay for it, else what the free ones think with. */
export function modelInUse(v: ModelsView): ModelOption | null {
  const id = v.bought === false && v.free ? v.free : v.model;
  return v.models.find((m) => m.id === id) ?? null;
}

/** The Stars, buying more, and the way to Plans and usage. */
export function AiCredits() {
  const { api } = useBunker();
  const { credits, reload } = useCredits();
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { void api<{ usage: UsageView }>("/api/harness/credits?usage=30").then((r) => setUsage(r.usage), () => {}); }, [api]);
  const low = !!credits?.low && credits.payingStars == null;
  const used = usage ? starsOf(usage.total) : null;
  return (
    <>
      <div className="row settings-row settings-stars">
        <span className="row-text">
          <span className="row-name">Stars</span>
          <span className="row-sub">
            {credits ? <><Stars n={credits.stars} size={12} /> left{credits.payingStars != null ? `, ${starCount(credits.payingStars)} on the way` : low && credits.stars > 0 ? ", running low" : ""}</> : <Skeleton w={90} h={14} />}
          </span>
          {credits ? <FreeMeter c={credits} /> : null}
        </span>
        <span className="row-end">
          <button type="button" className={cx("pill pill-sm", low ? "pill-ink" : "pill-tone")} onClick={() => setOpen(true)} disabled={!credits || credits.payingStars != null}>Buy Stars</button>
        </span>
      </div>
      <Link href="/agents/plans" className="row venue settings-row">
        <span className="row-text">
          <span className="row-name">Plans and usage</span>
          <span className="row-sub">{used == null ? <Skeleton w={150} h={14} /> : used > 0 ? `${starCount(used)} Stars in the last 30 days` : "No Stars used in the last 30 days"}</span>
        </span>
        <span className="row-end"><IconNext className="row-chev" /></span>
      </Link>
      {credits ? <TopUp open={open} credits={credits} onClose={() => setOpen(false)} onDone={() => { setOpen(false); void reload(); }} /> : null}
    </>
  );
}

/** The model the agents think with on Stars: read again as the picker opens, so Stars just bought count. */
export function AiModel() {
  const { api } = useBunker();
  const [models, setModels] = useState<ModelsView | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { void api<ModelsView>("/api/harness/ai-model").then(setModels, () => {}); }, [api, open]);
  const current = models ? modelInUse(models) : null;
  return (
    <>
      <button type="button" className="row venue settings-row" onClick={() => setOpen(true)} disabled={!models}>
        <span className="row-text">
          <span className="row-name">Model</span>
          <span className="row-sub">{current ? `${current.name}, by ${current.maker}` : models ? models.model : <Skeleton w={160} h={14} />}</span>
        </span>
        <span className="row-end"><IconNext className="row-chev" /></span>
      </button>
      <ModelPicker open={open} view={models} onClose={() => setOpen(false)} onPicked={(v) => { setModels(v); setOpen(false); }} />
    </>
  );
}

/** How much a message costs on a model, against the others: one to four of four. */
function Cost({ n }: { n: ModelOption["cost"] }) {
  if (!n) return null;
  return (
    <span className="model-cost" aria-label={`Costs ${n} of 4`} title={["", "Costs the least", "Costs little", "Costs more", "Costs the most"][n]}>
      {[1, 2, 3, 4].map((i) => <span key={i} className={i <= n ? "is-on" : undefined}>$</span>)}
    </span>
  );
}

/**
 * The models to pick from (the ones people use most), or another of OpenRouter's by its id. Free Stars think with GLM
 * 5.3 only: until there are bought Stars, the others wait, and say so.
 */
export function ModelPicker({ open, view, onClose, onPicked }: { open: boolean; view: ModelsView | null; onClose: () => void; onPicked: (v: ModelsView) => void }) {
  const { api } = useBunker();
  const [busy, setBusy] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setBusy(null); setErr(null); setOther(""); } }, [open]);
  const locked = view?.bought === false;
  const choose = async (id: string) => {
    if (busy) return;
    if (id === view?.model) { onClose(); return; }
    setBusy(id);
    setErr(null);
    try {
      onPicked(await api<ModelsView>("/api/harness/ai-model", { method: "PATCH", body: { model: id } }));
      track("model picked", { model: id, listed: !!view?.models.some((m) => m.id === id) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That model didn't stick.");
    } finally {
      setBusy(null);
    }
  };
  const typed = other.trim();
  const inUse = view ? modelInUse(view) : null;
  return (
    <Dialog open={open} onClose={onClose} title="Model" className="model-dialog">
      <div className="model-list" role="radiogroup" aria-label="Model">
        {view?.models.map((m) => {
          const on = m.id === inUse?.id;
          const waits = locked && !m.default;
          return (
            <button key={m.id} type="button" role="radio" aria-checked={on} className={cx("model-row", on && "is-on", waits && "is-locked")} onClick={() => void choose(m.id)} disabled={!!busy || waits}>
              <span className="model-text">
                <span className="model-name">{m.name}{m.default ? <span className="model-tag">Default</span> : null}</span>
                <span className="model-sub">{m.maker}{m.pictures ? ", sees pictures" : ""}{m.default && locked ? ", on your free Stars" : waits ? ", with Stars you buy" : ""}</span>
              </span>
              <span className="model-end">
                {busy === m.id ? <span className="spin" aria-hidden /> : <Cost n={m.cost} />}
                <span className="model-check" aria-hidden>{on ? <IconCheck /> : null}</span>
              </span>
            </button>
          );
        })}
      </div>
      {locked ? null : (
        <form className="model-other" onSubmit={(e) => { e.preventDefault(); if (typed) void choose(typed); }}>
          <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Another of OpenRouter's, by its id" aria-label="Another OpenRouter model, by its id" spellCheck={false} autoCapitalize="off" />
          <button type="submit" className="pill pill-sm pill-tone" disabled={!typed || !!busy}>
            {busy && busy === typed ? <span className="spin" aria-hidden /> : null}Use it
          </button>
        </form>
      )}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </Dialog>
  );
}
