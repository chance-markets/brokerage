"use client";

/**
 * Your agents' AI, in Settings, as rows for its groups: what's left of the AI credits with a top-up (first, and the
 * page's one black button while they run low) and what they paid for, agent by agent; then the model they think with
 * on AI credits (GLM 5.3 unless you pick another of OpenRouter's). The same rows in the desktop app, signed in.
 */
import { useEffect, useState } from "react";
import { Dialog } from "@/components/kit/Dialog";
import { IconCheck, IconNext } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { useBunker } from "@/components/providers/BunkerProvider";
import { track } from "@/lib/analytics";
import { cx } from "@/lib/cx";
import { lookSrc, usd, type CreditsView, type Look } from "@/lib/harness";
import { TopUp, creditsWords, useCredits } from "./Credits";

interface ModelOption { id: string; name: string; maker: string; cost: 1 | 2 | 3 | 4 | null; pictures: boolean; default: boolean }
interface ModelsView { model: string; models: ModelOption[] }
interface UsageView { days: number; total: number; items: { on: string; usd: number; name: string; look: Look | null }[] }

/** Dollars of credits, with what's under a cent said so rather than shown as nothing. */
const money = (v: number) => (v > 0 && v < 0.01 ? "under $0.01" : usd(v));

/** What's left, and that it's running low while there's still some. */
const leftWords = (c: CreditsView) => (c.low && c.paying == null && (c.usd > 0 || c.free > 0) ? `${creditsWords(c)}, running low` : creditsWords(c));

/** The AI credits and what they paid for. */
export function AiCredits() {
  const { api } = useBunker();
  const { credits, reload } = useCredits();
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [open, setOpen] = useState<"topup" | "usage" | null>(null);
  useEffect(() => { void api<{ usage: UsageView }>("/api/harness/credits?usage=30").then((r) => setUsage(r.usage), () => {}); }, [api]);
  const low = !!credits?.low && credits.paying == null;
  return (
    <>
      <div className="row settings-row">
        <span className="row-text">
          <span className="row-name">AI credits</span>
          <span className="row-sub">{credits ? leftWords(credits) : <Skeleton w={90} h={14} />}</span>
        </span>
        <span className="row-end">
          <button type="button" className={cx("pill pill-sm", low ? "pill-ink" : "pill-tone")} onClick={() => setOpen("topup")} disabled={!credits || credits.paying != null}>Top up</button>
        </span>
      </div>
      <button type="button" className="row venue settings-row" onClick={() => setOpen("usage")}>
        <span className="row-text">
          <span className="row-name">What your credits paid for</span>
          <span className="row-sub">{usage ? (usage.total > 0 ? `${money(usage.total)} in the last 30 days` : "Nothing in the last 30 days") : <Skeleton w={150} h={14} />}</span>
        </span>
        <span className="row-end"><IconNext className="row-chev" /></span>
      </button>
      {credits ? <TopUp open={open === "topup"} credits={credits} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void reload(); }} /> : null}
      <Usage open={open === "usage"} first={usage} onClose={() => setOpen(null)} />
    </>
  );
}

/** The model the agents think with on AI credits. */
export function AiModel() {
  const { api } = useBunker();
  const [models, setModels] = useState<ModelsView | null>(null);
  const [open, setOpen] = useState(false);
  // The free messages left, read as the picker opens: they always think with the default model, which says so.
  const [freeLeft, setFreeLeft] = useState(0);
  useEffect(() => { void api<ModelsView>("/api/harness/ai-model").then(setModels, () => {}); }, [api]);
  useEffect(() => {
    if (!open) return;
    void api<{ credits: CreditsView }>("/api/harness/credits").then((r) => setFreeLeft(r.credits.free), () => {});
  }, [api, open]);
  const current = models?.models.find((m) => m.id === models.model) ?? null;
  return (
    <>
      <button type="button" className="row venue settings-row" onClick={() => setOpen(true)} disabled={!models}>
        <span className="row-text">
          <span className="row-name">Model</span>
          <span className="row-sub">{current ? `${current.name}, by ${current.maker}` : models ? models.model : <Skeleton w={160} h={14} />}</span>
        </span>
        <span className="row-end"><IconNext className="row-chev" /></span>
      </button>
      <ModelPicker open={open} view={models} freeLeft={freeLeft} onClose={() => setOpen(false)} onPicked={(v) => { setModels(v); setOpen(false); }} />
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

/** The models to pick from (the ones people use most), or another of OpenRouter's by its id. */
function ModelPicker({ open, view, freeLeft, onClose, onPicked }: { open: boolean; view: ModelsView | null; freeLeft: number; onClose: () => void; onPicked: (v: ModelsView) => void }) {
  const { api } = useBunker();
  const [busy, setBusy] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (open) { setBusy(null); setErr(null); setOther(""); } }, [open]);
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
  return (
    <Dialog open={open} onClose={onClose} title="Model" className="model-dialog">
      <div className="model-list" role="radiogroup" aria-label="Model">
        {view?.models.map((m) => {
          const on = m.id === view.model;
          return (
            <button key={m.id} type="button" role="radio" aria-checked={on} className={cx("model-row", on && "is-on")} onClick={() => void choose(m.id)} disabled={!!busy}>
              <span className="model-text">
                <span className="model-name">{m.name}{m.default ? <span className="model-tag">Default</span> : null}</span>
                <span className="model-sub">{m.maker}{m.pictures ? ", sees pictures" : ""}{m.default && freeLeft > 0 ? ", answers your free messages" : ""}</span>
              </span>
              <span className="model-end">
                {busy === m.id ? <span className="spin" aria-hidden /> : <Cost n={m.cost} />}
                <span className="model-check" aria-hidden>{on ? <IconCheck /> : null}</span>
              </span>
            </button>
          );
        })}
      </div>
      <form className="model-other" onSubmit={(e) => { e.preventDefault(); if (typed) void choose(typed); }}>
        <input className="input" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Another of OpenRouter's, by its id" aria-label="Another OpenRouter model, by its id" spellCheck={false} autoCapitalize="off" />
        <button type="submit" className="pill pill-sm pill-tone" disabled={!typed || !!busy}>
          {busy && busy === typed ? <span className="spin" aria-hidden /> : null}Use it
        </button>
      </form>
      {err ? <p className="form-error" role="alert">{err}</p> : null}
    </Dialog>
  );
}

const SPANS: TabOption<"7" | "30" | "90">[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];
/** At most this many rows, the rest summed into one: the list fits without scrolling. */
const ROWS = 7;

/** What the credits paid for over a span, agent by agent, most first. */
function Usage({ open, first, onClose }: { open: boolean; first: UsageView | null; onClose: () => void }) {
  const { api } = useBunker();
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const [u, setU] = useState<UsageView | null>(first);
  useEffect(() => { if (open) { setDays("30"); setU(first); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    let live = true;
    void api<{ usage: UsageView }>(`/api/harness/credits?usage=${days}`).then((r) => { if (live) setU(r.usage); }, () => {});
    return () => { live = false; };
  }, [api, days, open]);
  const items = u ? (u.items.length > ROWS
    ? [...u.items.slice(0, ROWS - 1), { on: "rest", name: `${u.items.length - ROWS + 1} more`, look: null, usd: u.items.slice(ROWS - 1).reduce((t, i) => t + i.usd, 0) }]
    : u.items) : [];
  const most = items[0]?.usd ?? 0;
  return (
    <Dialog open={open} onClose={onClose} title="What your credits paid for" className="usage-dialog">
      <Tabs label="Over the last" value={days} options={SPANS} onChange={setDays} size="sm" />
      {!u ? <Skeleton w="100%" h={120} r={14} /> : !items.length ? <p className="usage-none">Nothing in the last {days} days.</p> : (
        <>
          <p className="usage-total">{money(u.total)}</p>
          <ul className="usage-list">
            {items.map((i) => (
              <li key={i.on} className="usage-row">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {i.look ? <img className="usage-face" src={lookSrc(i.look)} alt="" width={28} height={28} /> : <span className="usage-face" aria-hidden />}
                <span className="usage-name">{i.name}</span>
                <span className="usage-bar" aria-hidden><span style={{ width: `${Math.max(4, most ? (i.usd / most) * 100 : 0)}%` }} /></span>
                <span className="usage-usd">{money(i.usd)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
