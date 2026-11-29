/**
 * Connectors: MCP servers the person plugs in on this computer, for their agents to use with no Brokerage account.
 * `Connectors` is the whole screen: the computer's connectors (how each stands, a sign-in when one is due, whether it
 * asks first or runs on its own, removing it), the catalog, and one of your own by its link or the command that
 * starts it. `ConnectorPicker` is the first run's compact version, which fits the window. Keys, tokens and a
 * command's settings go to the main process and never come back.
 */
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from "react";
import type { CatalogEntry, ConnectorInput, ConnectorTrust, ConnectorView } from "@shared/ipc";
import { Dialog } from "@/components/kit/Dialog";
import { IconCheck, IconDelete, IconPlus } from "@/components/kit/house-icons";
import { Skeleton } from "@/components/kit/Skeleton";
import { Tabs } from "@/components/kit/Tabs";
import { ConnectorsPage } from "@/components/harness/ConnectorsPage";
import { desktopApi, useBunker } from "@/components/providers/BunkerProvider";
import { cx } from "@/lib/cx";

const bridge = () => window.brokerage.connectors;
const said = (e: unknown, fallback: string) => (e instanceof Error && e.message ? e.message : fallback);
const FRESH_MS = 5 * 60_000;
const SIGN_IN_LINE = "Finish signing in on the page that opened";

/** Sign-ins under way from this window, so a connector's catalog entry and its row both show the one wait. */
const signing = new Set<string>();
const signingSubs = new Set<() => void>();
const subscribeSigning = (fn: () => void) => { signingSubs.add(fn); return () => { signingSubs.delete(fn); }; };
const useSigning = (id: string | null | undefined) => useSyncExternalStore(subscribeSigning, () => !!id && signing.has(id));

async function signIn(id: string): Promise<ConnectorView> {
  signing.add(id);
  for (const fn of signingSubs) fn();
  try {
    return await bridge().signIn(id);
  } finally {
    signing.delete(id);
    for (const fn of signingSubs) fn();
  }
}

function useConnectors() {
  const [list, setList] = useState<ConnectorView[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  useEffect(() => {
    let live = true;
    void bridge().list().then((l) => { if (live) setList(l); });
    void bridge().catalog().then((c) => { if (live) setCatalog(c); });
    const off = bridge().onChange((l) => { if (live) setList(l); });
    return () => { live = false; off(); };
  }, []);
  return { list, catalog };
}

/* ── marks ── */

/** A maker's own icon in one rounded square; without one, the name's first letter, bare. */
function Mark({ entry, name, size }: { entry?: CatalogEntry | null; name: string; size: number }) {
  const [broken, setBroken] = useState(false);
  const style = { "--s": `${size}px` } as CSSProperties;
  if (entry?.mark && !broken) {
    return (
      <span className="cn-mark" style={style}>
        <img src={`/marks/${entry.mark}`} alt="" width={size} height={size} draggable={false} onError={() => setBroken(true)} />
      </span>
    );
  }
  return <span className="cn-mark is-letter" style={style} aria-hidden><span>{(name.trim().charAt(0) || "?").toUpperCase()}</span></span>;
}

const tools = (n: number) => (n === 1 ? "1 tool" : `${n} tools`);

/* ── one catalog entry: connect it in one press ── */

/**
 * `standalone` when nothing else on screen shows the connector (the first run): the entry then says where the
 * sign-in is waiting and offers to stop it. On the screen, the connector's own row does that.
 */
function Entry({ entry, mine, size, standalone }: { entry: CatalogEntry; mine: ConnectorView | null; size: number; standalone?: boolean }) {
  const [busy, setBusy] = useState(false);
  /** The words on the button when it was pressed: a busy button keeps them. */
  const [pressed, setPressed] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [key, setKey] = useState("");
  const waiting = useSigning(mine?.id);
  const label = mine?.status === "sign-in" ? "Sign in" : mine?.status === "error" ? "Try again" : "Connect";

  const connect = async () => {
    if (entry.auth === "key" && !mine && !key.trim()) { setAsking(true); return; }
    setErr(null);
    setPressed(label);
    setBusy(true);
    try {
      let v = mine ?? (await bridge().add({ catalog: entry.id, ...(key.trim() ? { key: key.trim() } : {}) }));
      if (v.status === "sign-in") v = await signIn(v.id);
      else if (v.status === "error") v = await bridge().check(v.id);
      if (v.status === "ready") { setAsking(false); setKey(""); }
      // A sign-in the person stopped comes back with nothing to say.
      else if (v.error) setErr(v.error);
    } catch (e) {
      setErr(said(e, "It didn't connect. Try again in a moment."));
    } finally {
      setBusy(false);
    }
  };

  const working = busy || waiting;
  const ready = mine?.status === "ready" && !working;
  const checking = mine?.status === "checking" && !working;
  const oops = working ? null : err ?? (mine?.status === "error" ? mine.error : null);
  const line = waiting && standalone ? SIGN_IN_LINE : oops ?? entry.line;
  return (
    <li className="cn-item">
      <Mark entry={entry} name={entry.name} size={size} />
      <span className="cn-text">
        <span className="cn-name">{entry.name}</span>
        <span className={cx("cn-sub", !!oops && "is-oops")} role={oops ? "alert" : undefined}>{line}</span>
        {asking && !mine ? (
          <form className="cn-key" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
            <input className="input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={`${entry.name} key`} aria-label={`${entry.name} key`} autoComplete="off" spellCheck={false} autoFocus />
          </form>
        ) : null}
      </span>
      <span className="cn-end">
        {ready ? (
          <span className="cn-done"><IconCheck size={16} />Connected</span>
        ) : checking ? (
          <span className="cn-done is-quiet"><span className="spin" aria-hidden />Checking</span>
        ) : (
          <>
            {waiting && standalone && mine ? (
              <button type="button" className="text-action is-quiet" onClick={() => void bridge().cancelSignIn(mine.id)}>Cancel</button>
            ) : null}
            <button type="button" className="pill pill-tone pill-sm" disabled={working || (asking && !key.trim())} aria-busy={working || undefined} onClick={() => void connect()}>
              {working ? <span className="spin" aria-hidden /> : null}{working ? pressed || label : label}
            </button>
          </>
        )}
      </span>
    </li>
  );
}

/* ── your own: a link (with a key if it needs one), or the command that starts it here ── */

/** "npx -y @scope/server --name 'a b'" as the program and its arguments, quotes kept together. */
export function splitCommand(s: string): string[] {
  const out: string[] = [];
  let cur = "", quote: string | null = null, any = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < s.length) cur += s[++i];
      else cur += ch;
    } else if (ch === '"' || ch === "'") { quote = ch; any = true; }
    else if (ch === "\\" && i + 1 < s.length) { cur += s[++i]; any = true; }
    else if (/\s/.test(ch)) { if (cur || any) out.push(cur); cur = ""; any = false; }
    else { cur += ch; any = true; }
  }
  if (cur || any) out.push(cur);
  return out;
}

/** NAME=value lines (an `export ` in front is fine, quotes around a value come off). */
export function parseSettings(s: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const raw of s.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    if (at <= 0) throw new Error(`Write "${line.slice(0, 30)}" as NAME=value.`);
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.endsWith(value[0])) value = value.slice(1, -1);
    env[line.slice(0, at).trim()] = value;
  }
  return env;
}

/** A key as typed: a bare key, or "Header-Name: value" for a server that wants it in a header of its own. */
function keyInput(k: string): { header?: string; value?: string } {
  const t = k.trim();
  if (!t) return {};
  const m = t.match(/^([A-Za-z0-9-]{1,64}):\s*(\S.*)$/);
  return m ? { header: m[1], value: m[2] } : { value: t };
}

function nameFromLink(s: string): string {
  try {
    const parts = new URL(s.trim()).hostname.split(".").filter((p) => !/^(www|mcp|api|app|server)$/i.test(p));
    const main = parts.length > 1 ? parts[parts.length - 2] : parts[0] ?? "";
    return main ? main.charAt(0).toUpperCase() + main.slice(1) : "";
  } catch {
    return "";
  }
}

/** "npx -y @maker/prices-server@latest" is prices-server. */
function nameFromCommand(s: string): string {
  const words = splitCommand(s.trim());
  const last = [...words.slice(1)].reverse().find((w) => !w.startsWith("-")) ?? words[0] ?? "";
  return (last.split("/").pop() ?? "").replace(/(.)@[^@]*$/, "$1").replace(/\.(m?js|py|ts)$/, "");
}

function AddOwn({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<"link" | "command">("link");
  const [link, setLink] = useState("");
  const [key, setKey] = useState("");
  const [command, setCommand] = useState("");
  const [settings, setSettings] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"add" | "sign-in" | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const reset = () => { setLink(""); setKey(""); setCommand(""); setSettings(""); setName(""); setErr(null); };
  const close = () => { if (pending) void bridge().cancelSignIn(pending); reset(); onClose(); };
  const guess = mode === "link" ? nameFromLink(link) : nameFromCommand(command);
  const ready = mode === "link" ? !!link.trim() : !!command.trim();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setErr(null);
    setBusy("add");
    try {
      let input: ConnectorInput;
      if (mode === "link") input = { name: name.trim() || guess, url: link.trim(), ...keyInput(key) };
      else {
        const [cmd, ...args] = splitCommand(command.trim());
        input = { name: name.trim() || guess, command: cmd ?? "", args, env: parseSettings(settings) };
      }
      const v = await bridge().add(input);
      if (v.status === "sign-in") {
        // It wants a sign-in: its page opens in the browser, and the dialog waits for it.
        setPending(v.id);
        setBusy("sign-in");
        await signIn(v.id);
      }
      reset();
      onClose();
    } catch (e2) {
      setErr(said(e2, "It wasn't added."));
    } finally {
      setBusy(null);
      setPending(null);
    }
  };

  return (
    <Dialog open={open} onClose={close} title="Add your own" className="cn-own">
      <form className="dialog-body" onSubmit={(e) => void submit(e)}>
        <Tabs value={mode} onChange={(m) => { setMode(m); setErr(null); }} label="How it connects" fill options={[{ value: "link", label: "A link" }, { value: "command", label: "A command" }]} />
        {mode === "link" ? (
          <>
            <label className="field">
              <span className="field-label">Link</span>
              <input className="input" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://example.com/mcp" autoComplete="off" spellCheck={false} data-autofocus />
            </label>
            <label className="field">
              <span className="field-label">Key</span>
              <input className="input" type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Only if it needs one" autoComplete="off" spellCheck={false} />
            </label>
          </>
        ) : (
          <>
            <label className="field">
              <span className="field-label">Command</span>
              <input className="input" value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx -y @maker/server" autoComplete="off" spellCheck={false} data-autofocus />
            </label>
            <label className="field">
              <span className="field-label">Settings</span>
              <textarea className="cn-area" rows={2} value={settings} onChange={(e) => setSettings(e.target.value)} placeholder="NAME=value, one a line, if it needs any" spellCheck={false} />
            </label>
          </>
        )}
        <label className="field">
          <span className="field-label">Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={guess || "What to call it"} maxLength={60} autoComplete="off" />
        </label>
        {busy === "sign-in" ? <p className="cn-note" role="status">{SIGN_IN_LINE}</p> : err ? <p className="form-error" role="alert">{err}</p> : null}
        <div className="actions">
          {busy === "sign-in" && pending ? <button type="button" className="text-action is-quiet" onClick={() => void bridge().cancelSignIn(pending)}>Cancel</button> : null}
          <button type="submit" className="pill pill-ink" disabled={!ready || !!busy} aria-busy={!!busy || undefined}>
            {busy ? <span className="spin" aria-hidden /> : null}Add
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/** The catalog's last place: one of your own. */
function OwnEntry({ added, size, onOpen }: { added: ConnectorView[]; size: number; onOpen: () => void }) {
  return (
    <li className="cn-item">
      <span className="cn-mark is-plus" style={{ "--s": `${size}px` } as CSSProperties} aria-hidden><IconPlus size={22} /></span>
      <span className="cn-text">
        <span className="cn-name">Your own</span>
        <span className="cn-sub">{added.length ? `Added: ${added.map((c) => c.name).join(", ")}` : "A link, or a program on this computer"}</span>
      </span>
      <span className="cn-end">
        <button type="button" className="pill pill-tone pill-sm" onClick={onOpen}>{added.length ? "Add another" : "Add"}</button>
      </span>
    </li>
  );
}

/* ── the computer's connectors ── */

function Mine({ c, entry, everywhere = false }: {
  c: ConnectorView;
  entry: CatalogEntry | null;
  /** Signed in, and the account connects this service too: it can move up to the account in one sign-in. */
  everywhere?: boolean;
}) {
  const [busy, setBusy] = useState<"check" | "remove" | "everywhere" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const waiting = useSigning(c.id);

  // The same service on the account: signed in to once, in the browser, it then works for every agent everywhere.
  const moveUp = async () => {
    setErr(null);
    setBusy("everywhere");
    try {
      const r = await desktopApi<{ signIn: string | null }>("/api/harness/connectors?on=account", { body: { catalog: c.from, from: "app" } });
      if (r.signIn) {
        void window.brokerage.openExternal(r.signIn);
        setSent(true);
      }
    } catch (e) {
      setErr(said(e, "That didn't start. Try again."));
    } finally {
      setBusy(null);
    }
  };

  const run = async (what: "sign-in" | "check" | "remove") => {
    setErr(null);
    if (what !== "sign-in") setBusy(what);
    try {
      if (what === "sign-in") await signIn(c.id);
      else if (what === "check") await bridge().check(c.id);
      else await bridge().remove(c.id);
    } catch (e) {
      setErr(said(e, "That didn't work. Try again."));
    } finally {
      setBusy(null);
    }
  };
  const trust = (t: ConnectorTrust) => { void bridge().setTrust(c.id, t).catch((e) => setErr(said(e, "That didn't change."))); };

  const checking = (c.status === "checking" || busy === "check") && !waiting;
  const oops = waiting ? null : err ?? (c.status === "error" && !checking ? c.error : null);
  const sub = confirm
    ? "Remove it? Your agents stop using its tools."
    : sent ? "Finish the sign-in in your browser: it then works on your account everywhere."
    : waiting ? SIGN_IN_LINE
    : checking ? null
    : oops ?? (c.status === "sign-in" ? c.error ?? "Sign in to use it" : `${c.host} · ${tools(c.tools.length)}`);
  return (
    <li className="cn-row">
      <Mark entry={entry} name={c.name} size={40} />
      <span className="cn-text">
        <span className="cn-name">{c.name}</span>
        {checking && !confirm ? (
          <span className="cn-sub is-busy" role="status"><span className="spin" aria-hidden />Checking</span>
        ) : (
          <span className={cx("cn-sub", !!oops && !confirm && "is-oops")} role={oops ? "alert" : undefined}>{sub}</span>
        )}
      </span>
      <span className="cn-end">
        {confirm ? (
          <>
            <button type="button" className="text-action is-quiet" onClick={() => setConfirm(false)}>Keep it</button>
            <button type="button" className="pill pill-ink pill-sm" disabled={busy === "remove"} aria-busy={busy === "remove" || undefined} onClick={() => void run("remove")}>
              {busy === "remove" ? <span className="spin" aria-hidden /> : null}Remove
            </button>
          </>
        ) : (
          <>
            {waiting ? (
              <button type="button" className="text-action is-quiet" onClick={() => void bridge().cancelSignIn(c.id)}>Cancel</button>
            ) : null}
            {everywhere && !sent && c.status !== "sign-in" && !waiting ? (
              <button type="button" className="text-action is-quiet" disabled={!!busy} aria-busy={busy === "everywhere" || undefined} onClick={() => void moveUp()}>
                {busy === "everywhere" ? <span className="spin" aria-hidden /> : null}Use everywhere
              </button>
            ) : null}
            {c.status === "sign-in" || waiting ? (
              <button type="button" className="pill pill-tone pill-sm" disabled={waiting || !!busy} aria-busy={waiting || undefined} onClick={() => void run("sign-in")}>
                {waiting ? <span className="spin" aria-hidden /> : null}Sign in
              </button>
            ) : c.status === "error" && !checking ? (
              <button type="button" className="pill pill-tone pill-sm" disabled={!!busy} onClick={() => void run("check")}>Check again</button>
            ) : null}
            <Tabs
              value={c.trust}
              onChange={trust}
              label={`How ${c.name}'s tools run`}
              size="sm"
              className="cn-trust"
              options={[{ value: "ask", label: "Ask first" }, { value: "auto", label: "Runs on its own" }]}
            />
            <button type="button" className="icon-btn cn-remove" aria-label={`Remove ${c.name}`} title="Remove" onClick={() => setConfirm(true)}>
              <IconDelete size={18} />
            </button>
          </>
        )}
      </span>
    </li>
  );
}

/* ── the screens ── */

function Rows({ n, className }: { n: number; className: string }) {
  return (
    <ul className={className} aria-busy="true" aria-label="Loading connectors">
      {Array.from({ length: n }, (_, i) => (
        <li key={i} className="cn-item is-skel">
          <Skeleton w={40} h={40} r={9} />
          <span className="cn-text"><Skeleton w={120} h={16} /><Skeleton w={200} h={13} /></span>
        </li>
      ))}
    </ul>
  );
}

/** The whole screen: the computer's connectors, then the catalog and one of your own. */
/** The services the account connects itself (its catalog), once this computer is signed in. */
function useAccountServices(signedIn: boolean): Set<string> | null {
  const [ids, setIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!signedIn) { setIds(null); return; }
    let live = true;
    void desktopApi<{ catalog?: { id: string }[]; connectors?: { from?: string | null }[] }>("/api/harness/connectors?on=account").then(
      (r) => { if (live) setIds(new Set([...(r.catalog ?? []).map((e) => e.id), ...(r.connectors ?? []).flatMap((c) => (c.from ? [c.from] : []))])); },
      () => { if (live) setIds(new Set()); },
    );
    return () => { live = false; };
  }, [signedIn]);
  return ids;
}

export function Connectors() {
  const { list, catalog } = useConnectors();
  const b = useBunker();
  // Signed in, the account's part comes first: what's connected there works for every agent, on every device.
  const signedIn = b.session?.phase === "signed-in";
  const account = useAccountServices(signedIn);
  const [own, setOwn] = useState(false);
  const entryOf = useCallback((c: ConnectorView) => (c.from ? catalog?.find((e) => e.id === c.from) ?? null : null), [catalog]);
  // The catalog offers what isn't here yet. One connected on this visit stays, saying so where it was pressed.
  const [here, setHere] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (list && !here) setHere(new Set(list.flatMap((c) => (c.from ? [c.from] : []))));
  }, [list, here]);
  // The services the account connects are offered in its part; here, only what stays on this computer.
  const offered = (catalog ?? []).filter((e) => !here?.has(e.id) || !list?.some((c) => c.from === e.id)).filter((e) => !account?.has(e.id));

  // How each one stands now, once the list first arrives, for those not looked at in a while (a sign-in that ran
  // out shows up here).
  const loaded = !!list;
  useEffect(() => {
    for (const c of list ?? []) {
      if (c.status !== "checking" && c.status !== "sign-in" && Date.now() - (c.checkedAt ?? 0) > FRESH_MS) void bridge().check(c.id).catch(() => {});
    }
  }, [loaded]);

  return (
    <div className="page cn-page">
      <h1 className="t-title">Connectors</h1>
      {signedIn ? <ConnectorsPage embedded from="app" openSignIn={(u) => void window.brokerage.openExternal(u)} /> : null}
      {list?.length ? (
        <section className="dsk-sec" aria-labelledby="cn-mine">
          <h2 id="cn-mine" className="dsk-sec-head">On this computer</h2>
          <ul className="cn-mine">
            {list.map((c) => <Mine key={c.id} c={c} entry={entryOf(c)} everywhere={!!c.from && !!account?.has(c.from)} />)}
          </ul>
        </section>
      ) : null}
      <section className="dsk-sec" aria-labelledby="cn-add">
        <h2 id="cn-add" className="dsk-sec-head">{signedIn ? "Add to this computer" : "Add a connector"}</h2>
        {catalog && list && here ? (
          <ul className="cn-grid">
            {offered.map((e) => <Entry key={e.id} entry={e} mine={list.find((c) => c.from === e.id) ?? null} size={40} />)}
            <OwnEntry added={[]} size={40} onOpen={() => setOwn(true)} />
          </ul>
        ) : <Rows n={6} className="cn-grid" />}
      </section>
      <AddOwn open={own} onClose={() => setOwn(false)} />
    </div>
  );
}

/** The first run's version: the catalog and one of your own, as a list that fits the window. */
export function ConnectorPicker() {
  const { list, catalog } = useConnectors();
  const [own, setOwn] = useState(false);
  if (!catalog || !list) return <Rows n={6} className="cn-pick" />;
  return (
    <>
      <ul className="cn-pick" aria-label="Connectors">
        {catalog.map((e) => <Entry key={e.id} entry={e} mine={list.find((c) => c.from === e.id) ?? null} size={36} standalone />)}
        <OwnEntry added={list.filter((c) => !c.from)} size={36} onOpen={() => setOwn(true)} />
      </ul>
      <AddOwn open={own} onClose={() => setOwn(false)} />
    </>
  );
}
