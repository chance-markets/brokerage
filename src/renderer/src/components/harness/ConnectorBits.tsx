"use client";

/**
 * What the agent settings' Connectors page and the Connectors place share: a connector's mark, the words for how it
 * stands, and the form that connects a server of the owner's own by its link (and a key, if it needs one).
 */
import { useState } from "react";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { ConnectorView } from "@/lib/harness";

/** Known services, by the host their MCP server answers on. */
const MAKER_MARKS: [RegExp, string][] = [
  [/(^|\.)coinbase\.com$/i, "coinbase"],
  [/(^|\.)robinhood\.com$/i, "robinhood"],
  [/(^|\.)ibkr\.com$/i, "ibkr"],
  [/(^|\.)coingecko\.com$/i, "coingecko"],
  [/(^|\.)alphavantage\.co$/i, "alphavantage"],
  [/(^|\.)exa\.ai$/i, "exa"],
  [/(^|\.)tavily\.com$/i, "tavily"],
  [/(^|\.)coinmarketcap\.com$/i, "coinmarketcap"],
  [/(^|\.)twelvedata\.com$/i, "twelvedata"],
  [/(^|\.)massive\.com$/i, "massive"],
];
/** The services whose own icon is in public/marks: the rest show their first letter. */
const HAS_MARK = new Set(["coinbase", "robinhood", "ibkr", "coingecko", "alphavantage", "coinmarketcap"]);
export const hasMark = (id: string) => HAS_MARK.has(id);

export const TRUST_OPTS: { value: ConnectorView["trust"]; label: string }[] = [
  { value: "ask", label: "Ask first" },
  { value: "auto", label: "On its own" },
];

/** Which known service a connector is: the catalog entry it was added as, else the one its host belongs to. */
export const makerOf = (c: { host?: string; from?: string | null }): string | null =>
  c.from ?? (c.host ? MAKER_MARKS.find(([re]) => re.test(c.host!))?.[1] ?? null : null);

/** The service's own icon when it's a known one; anything else, its first letter, bare. */
export function ConnectorMark({ c, size = 28 }: { c: { name: string; host?: string; from?: string | null; id?: string }; size?: number }) {
  const [broken, setBroken] = useState(false);
  const maker = makerOf(c);
  if (maker && HAS_MARK.has(maker) && !broken) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="cx-mark" src={`/marks/${maker}.webp`} alt="" width={size} height={size} style={{ width: size, height: size }} draggable={false} onError={() => setBroken(true)} />;
  }
  return <span className="cx-mark is-letter" style={{ width: size, height: size }} aria-hidden>{(c.name.trim()[0] ?? "·").toUpperCase()}</span>;
}

/** How it stands, in a few words: what it needs next, or how many tools it brings and from where. */
export function connectorLine(c: ConnectorView): string {
  if (c.status === "sign-in") return c.tools.length ? "Needs a new sign-in" : "Waiting for you to sign in";
  if (c.status === "checking") return "Checking";
  if (c.error) return c.error;
  const tools = `${c.tools.length} ${c.tools.length === 1 ? "tool" : "tools"}`;
  return c.where === "computer" ? `${tools} · on this computer` : `${tools} · ${c.host}`;
}

const BLANK = { name: "", url: "", header: "Authorization", value: "" };

/** Connect a server of the owner's own: its name, its MCP link, and a key only if it needs one. */
export function ConnectorForm({ onAdded, onCancel, title, path = "/api/harness/connectors" }: {
  onAdded: (c: ConnectorView) => void;
  onCancel?: () => void;
  title?: string;
  /** Where it's added: the account by default; the desktop app's own list answers the same path without `?on=account`. */
  path?: string;
}) {
  const { api } = useBunker();
  const [f, setF] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = !!f.name.trim() && !!f.url.trim();
  const connect = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ connector: ConnectorView }>(path, { body: { name: f.name, url: f.url, ...(f.value.trim() ? { header: f.header.trim() || "Authorization", value: f.value } : {}) } });
      setF(BLANK);
      onAdded(r.connector);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="cx-form" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      {title ? <span className="cx-own">{title}</span> : null}
      <label className="field"><span className="t-label">Name</span><input className="input" value={f.name} maxLength={40} placeholder="CoinGecko" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="field"><span className="t-label">Server link</span><input className="input" value={f.url} inputMode="url" spellCheck={false} placeholder="https://example.com/mcp" onChange={(e) => setF({ ...f, url: e.target.value })} /></label>
      <label className="field"><span className="t-label">Key</span><input className="input" type="password" autoComplete="off" value={f.value} placeholder="Only if it needs one" onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
      {f.value.trim() ? (
        <label className="field"><span className="t-label">Sent in the header</span><input className="input" value={f.header} spellCheck={false} placeholder="Authorization" onChange={(e) => setF({ ...f, header: e.target.value })} /></label>
      ) : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="cx-form-foot">
        {onCancel ? <button type="button" className="text-action" onClick={onCancel}>Cancel</button> : null}
        <button type="submit" className="pill pill-ink" disabled={busy || !ok} aria-busy={busy || undefined}>
          {busy ? <span className="spin" aria-hidden /> : null}Connect
        </button>
      </div>
    </form>
  );
}
