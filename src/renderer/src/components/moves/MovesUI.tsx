"use client";

/**
 * Every money move starts here: Deposit, Send, Top up and Withdraw, each a short form that quotes live, then the
 * move's journey. Open them from anywhere with useMovesUI().open(...).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { isAddress } from "viem";
import { useConnectWallet, useWallets, type ConnectedWallet } from "@privy-io/react-auth";
import { Dialog } from "@/components/kit/Dialog";
import { Tabs, type TabOption } from "@/components/kit/Tabs";
import { IconCheck } from "@/components/kit/house-icons";
import { ChainMark, NearIntentsMark, NetworkMark } from "@/components/kit/Marks";
import { ApiError, useBunker } from "@/components/providers/BunkerProvider";
import { usePerps } from "@/components/providers/PerpsProvider";
import { formatUsd, shortAddress, unitsToDecimal } from "@/lib/format";
import { CHAIN_IDS, GAS_COIN, NETWORK_NAMES, isActive, moveTitle, type MoveView, type Network, type Quote } from "@/lib/moves";
import { Journey, MoveSums } from "./Journey";
import { AmountField, NetworkPicker, QuoteFacts, typed6, usd6, useQuote } from "./money";
import { NearDeposit, NearDepositBox, NearSums } from "./NearDeposit";
import { NearSend } from "./NearSend";
import SolanaDeposit from "./SolanaDeposit";

type Open = { kind: "deposit" } | { kind: "send" } | { kind: "topup" } | { kind: "withdraw" } | { kind: "pmdeposit" } | { kind: "pmwithdraw" } | { kind: AccountKind } | { kind: "move"; id: string };
const Ctx = createContext<{ open(o: Open): void } | null>(null);

export function useMovesUI() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useMovesUI outside MovesUI");
  return c;
}

/** The same, or null where a screen sits outside it (a chat that only shows moves, in a frame without the money screens). */
export const useMovesUIIfAny = () => useContext(Ctx);

export function MovesUI({ children }: { children: ReactNode }) {
  const [o, setO] = useState<Open | null>(null);
  const close = useCallback(() => setO(null), []);
  const started = useCallback((id: string) => setO({ kind: "move", id }), []);
  const deposit = useCallback(() => setO({ kind: "deposit" }), []);
  const value = useMemo(() => ({ open: setO }), []);
  return (
    <Ctx.Provider value={value}>
      {children}
      <DepositDialog open={o?.kind === "deposit"} onClose={close} onStarted={started} />
      <SendDialog open={o?.kind === "send"} onClose={close} onStarted={started} onDeposit={deposit} />
      <VenueDialog kind="topup" open={o?.kind === "topup"} onClose={close} onStarted={started} onDeposit={deposit} />
      <VenueDialog kind="withdraw" open={o?.kind === "withdraw"} onClose={close} onStarted={started} />
      <PolymarketDialog kind="pmdeposit" open={o?.kind === "pmdeposit"} onClose={close} onStarted={started} onDeposit={deposit} />
      <PolymarketDialog kind="pmwithdraw" open={o?.kind === "pmwithdraw"} onClose={close} onStarted={started} />
      {ACCOUNT_KINDS.map((k) => (
        <AccountDialog key={k} kind={k} open={o?.kind === k} onClose={close} onStarted={started} onDeposit={ACCOUNTS[k].add ? deposit : undefined} />
      ))}
      <MoveDialog id={o?.kind === "move" ? o.id : null} onClose={close} />
    </Ctx.Provider>
  );
}

const NETWORKS: Network[] = ["arbitrum", "base", "optimism", "monad", "arc", "ethereum"];

function NetworkChoice({ value, onChange, label }: { value: Network; onChange: (n: Network) => void; label: string }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="choices is-grid" role="radiogroup" aria-label={label}>
        {NETWORKS.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={value === n} className="choice" onClick={() => onChange(n)}>
            <ChainMark chain={n} size={26} className="choice-mark" />
            <span className="choice-name">{NETWORK_NAMES[n]}</span>
            <span className="tick" aria-hidden><IconCheck /></span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Wallet errors in words: a refusal is the person's choice, anything else is a calm retry. */
function walletWords(e: unknown, network: Network): string {
  const m = e instanceof Error ? e.message : String(e ?? "");
  const code = (e as { code?: number } | null)?.code;
  if (code === 4001 || /reject|denied|cancel/i.test(m)) return "You cancelled in your wallet. Nothing moved.";
  if (/insufficient funds|gas/i.test(m)) return `Your wallet needs a little ${GAS_COIN[network]} on ${NETWORK_NAMES[network]} to send it.`;
  if (e instanceof ApiError) return e.message;
  return "Your wallet couldn't send this. Nothing moved.";
}

type Provider = { request(a: { method: string; params?: unknown[] }): Promise<unknown> };
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
/** The person said no in their wallet: the one case where nothing can have been sent. */
const isRejection = (e: unknown) => (e as { code?: number } | null)?.code === 4001 || /reject|denied|cancel/i.test(e instanceof Error ? e.message : String(e ?? ""));
const hexChain = (id: number) => `0x${id.toString(16)}`;

/** EIP-5792: can this wallet send several calls as one atomic batch on this chain? */
async function canBatch(provider: Provider, address: string, chainId: number): Promise<boolean> {
  try {
    const caps = (await provider.request({ method: "wallet_getCapabilities", params: [address, [hexChain(chainId)]] })) as
      Record<string, { atomic?: { status?: string }; atomicBatch?: { supported?: boolean } }> | null;
    const c = caps?.[hexChain(chainId)] ?? caps?.[String(chainId)] ?? caps?.["0x0"];
    const atomic = c?.atomic?.status ?? (c?.atomicBatch?.supported ? "supported" : undefined);
    return atomic === "supported" || atomic === "ready";
  } catch {
    return false;
  }
}

/**
 * Send the calls as one atomic batch (EIP-5792) and wait for the wallet to land it. `onSent` fires once the wallet
 * has taken it: from then on it may land, so the deposit is never cancelled. Returns the transaction hash, or null
 * when the wallet hasn't said yet (the server finds the burn on chain by itself).
 */
async function sendBatch(provider: Provider, address: string, chainId: number, calls: { to: string; data: string }[], onSent: () => void): Promise<string | null> {
  const body = { chainId: hexChain(chainId), from: address, calls: calls.map((c) => ({ to: c.to, data: c.data, value: "0x0" })) };
  let res: unknown;
  try {
    res = await provider.request({ method: "wallet_sendCalls", params: [{ version: "2.0.0", atomicRequired: true, ...body }] });
  } catch (e) {
    // Only a wallet on the spec's first version gets a second try; anything else (a refusal included) stands.
    if ((e as { code?: number } | null)?.code !== -32602) throw e;
    res = await provider.request({ method: "wallet_sendCalls", params: [{ version: "1.0", ...body }] });
  }
  onSent();
  const id = typeof res === "string" ? res : (res as { id?: string } | null)?.id;
  if (!id) return null;
  const until = Date.now() + 5 * 60_000;
  while (Date.now() < until) {
    const st = (await provider.request({ method: "wallet_getCallsStatus", params: [id] }).catch(() => null)) as
      { status?: number | string; receipts?: { transactionHash?: string; status?: string }[] } | null;
    if (st?.status === 200 || st?.status === "CONFIRMED") {
      const r = st.receipts?.[st.receipts.length - 1];
      if (r?.status && r.status !== "0x1" && r.status !== "success") throw new Error("Your wallet's transaction didn't go through, so nothing moved.");
      return r?.transactionHash ?? null;
    }
    if (typeof st?.status === "number" && st.status >= 400) throw new Error("Your wallet's transaction didn't go through, so nothing moved.");
    await sleep(2000);
  }
  return null;
}

/* ── Deposit: from a wallet on Solana, an EVM wallet through Circle, or any coin on any network through NEAR Intents ── */

type DepositFrom = "solana" | "evm" | "near";
const WALLET_KINDS: TabOption<DepositFrom>[] = [
  { value: "solana", label: <span className="tab-mark"><NetworkMark chain="solana" size={18} />Solana</span> },
  { value: "evm", label: <span className="tab-mark"><ChainMark chain="ethereum" size={18} /><span>EVM<span className="tab-more"> wallet</span></span></span> },
  { value: "near", label: <span className="tab-mark"><NearIntentsMark size={18} /><span>NEAR<span className="tab-more"> Intents</span></span></span> },
];

function DepositDialog({ open, onClose, onStarted }: { open: boolean; onClose: () => void; onStarted: (id: string) => void }) {
  const [kind, setKind] = useState<DepositFrom>("solana");
  const line = kind === "near" ? "Any coin, from any network or exchange. It lands in your balance as USDC." : "USDC into your balance, from a wallet you already use.";
  return (
    <Dialog open={open} onClose={onClose} title="Deposit" line={line} host={{ who: "chief", pose: "pouch" }}>
      <Tabs value={kind} options={WALLET_KINDS} onChange={setKind} label="Deposit from" fill className="send-to" />
      {kind === "solana" ? <SolanaDeposit open={open} onStarted={onStarted} />
        : kind === "near" ? <NearDeposit open={open} onStarted={onStarted} />
        : <EvmDeposit open={open} onStarted={onStarted} />}
    </Dialog>
  );
}

type Held = { usdc6: bigint; allowance6: bigint };

/**
 * From an EVM wallet: connect it, see its USDC on every network, pick one. The wallet burns through Circle Fast to the
 * account's wallet on Solana, and Circle delivers it there.
 */
function EvmDeposit({ open, onStarted }: { open: boolean; onStarted: (id: string) => void }) {
  const b = useBunker();
  const { api } = b;
  const { wallets } = useWallets();
  const external = wallets.filter((w) => !(w.walletClientType ?? "").startsWith("privy"));
  const [chosen, setChosen] = useState<string | null>(null);
  // The wallet just connected is the one used.
  const { connectWallet } = useConnectWallet({ onSuccess: ({ wallet: w }) => setChosen(w.address) });
  const wallet: ConnectedWallet | undefined = external.find((w) => w.address.toLowerCase() === chosen?.toLowerCase()) ?? external[0];
  const [held, setHeld] = useState<{ address: string; rows: Partial<Record<Network, Held>> } | null>(null);
  const [network, setNetwork] = useState<Network | null>(null);
  const [amount, setAmount] = useState("");
  const { quote, error, blocked } = useQuote("deposit", network ? amount : "", network ?? undefined);
  const [busy, setBusy] = useState<null | "starting" | "switching" | "batch" | "landing" | "approving" | "confirming" | "burning">(null);
  const [err, setErr] = useState<string | null>(null);
  const [batchable, setBatchable] = useState<boolean | null>(null);
  const address = wallet?.address ?? null;

  // Whether this wallet can allow and deposit in one signature on this network (EIP-5792).
  useEffect(() => {
    if (!wallet || !network) { setBatchable(null); return; }
    let dead = false;
    setBatchable(null);
    wallet.getEthereumProvider()
      .then((p) => canBatch(p as Provider, wallet.address, CHAIN_IDS[network]))
      .then((ok) => { if (!dead) setBatchable(ok); }, () => { if (!dead) setBatchable(false); });
    return () => { dead = true; };
  }, [wallet, network]);

  useEffect(() => {
    if (!open) { setAmount(""); setErr(null); setBusy(null); }
  }, [open]);

  // What the wallet holds on each network; it starts on the one with the most USDC.
  useEffect(() => {
    if (!open || !address) return;
    let dead = false;
    setHeld(null);
    api<{ balances: Record<string, { usdc6: string; allowance6: string } | null> }>(`/api/evm?address=${address}`)
      .then((r) => {
        if (dead) return;
        const rows: Partial<Record<Network, Held>> = {};
        for (const n of NETWORKS) {
          const x = r.balances[n];
          if (x) rows[n] = { usdc6: BigInt(x.usdc6), allowance6: BigInt(x.allowance6) };
        }
        setHeld({ address, rows });
        const richest = NETWORKS.filter((n) => (rows[n]?.usdc6 ?? 0n) > 0n).sort((x, y) => ((rows[y]!.usdc6 > rows[x]!.usdc6) ? 1 : -1))[0] ?? null;
        setNetwork((cur) => (cur && (rows[cur]?.usdc6 ?? 0n) > 0n ? cur : richest));
      })
      .catch(() => { if (!dead) setHeld({ address, rows: {} }); });
    return () => { dead = true; };
  }, [open, address, api]);

  const rows = held?.address === address ? held.rows : null;
  const has = network && rows ? rows[network] ?? null : null;
  const a = typed6(amount);
  const needsAllowance = !!a && (!has || has.allowance6 < a);
  const short = !!(a && has && a > has.usdc6);
  const problem = !wallet || !network ? "Pick a network" : !a ? "Enter an amount" : short ? `Not that much on ${NETWORK_NAMES[network]}` : blocked ?? (!quote ? "Checking fees" : null);

  /** After the allowance is signed: wait until the chain shows it, so the deposit's own check passes in the wallet. */
  const untilAllowance = async (need: bigint) => {
    const until = Date.now() + 4 * 60_000;
    while (Date.now() < until) {
      const r = await api<{ allowance6: string }>(`/api/evm?network=${network}&address=${wallet!.address}`).catch(() => null);
      if (r && BigInt(r.allowance6) >= need) { await sleep(3000); return; } // a moment more, for the wallet's own node
      await sleep(2500);
    }
    throw new Error("Your allowance is taking a while to confirm. Nothing moved; try the deposit again in a minute.");
  };

  const submit = async () => {
    if (busy || problem || !wallet || !network || !a || !quote) return;
    setErr(null);
    setBusy("starting");
    let moveId: string | null = null;
    let sent = false;
    try {
      const r = await api<{ move: MoveView; calls: { to: `0x${string}`; data: `0x${string}` }[]; chainId: number }>("/api/moves", {
        body: { kind: "deposit", network, from: wallet.address, amount: unitsToDecimal(a, 6) },
      });
      moveId = r.move.id;
      b.track(r.move);
      setBusy("switching");
      await wallet.switchChain(r.chainId);
      const provider = (await wallet.getEthereumProvider()) as Provider;
      const [approve, burn] = r.calls;
      let hash: string | null;
      if (needsAllowance && (await canBatch(provider, wallet.address, r.chainId))) {
        setBusy("batch");
        hash = await sendBatch(provider, wallet.address, r.chainId, [approve, burn], () => { sent = true; setBusy("landing"); });
      } else {
        if (needsAllowance) {
          setBusy("approving");
          await provider.request({ method: "eth_sendTransaction", params: [{ from: wallet.address, to: approve.to, data: approve.data }] });
          setBusy("confirming");
          await untilAllowance(a);
        }
        setBusy("burning");
        hash = (await provider.request({ method: "eth_sendTransaction", params: [{ from: wallet.address, to: burn.to, data: burn.data }] })) as string;
        sent = true;
      }
      if (hash) {
        const done = await api<{ move: MoveView }>(`/api/moves/${r.move.id}`, { body: { action: "burned", txHash: hash } });
        b.track(done.move);
      }
      onStarted(r.move.id);
    } catch (e) {
      // Only a refusal before the deposit went out cancels it. Anything else may still land: the server keeps watching.
      if (moveId && !sent && isRejection(e)) await api(`/api/moves/${moveId}`, { body: { action: "cancel" } }).catch(() => undefined);
      setErr(sent ? "Your wallet sent it. It shows up here once it lands." : walletWords(e, network));
      b.refresh();
    } finally {
      setBusy(null);
    }
  };

  if (!wallet) {
    return (
      <>
        <p className="field-note">MetaMask, Rabby, Coinbase Wallet or any EVM wallet. You&apos;ll see its USDC on each network.</p>
        <div className="actions">
          <button type="button" className="pill pill-ink pill-lg pill-full" onClick={() => connectWallet({ walletChainType: "ethereum-only" })}>Connect a wallet</button>
        </div>
      </>
    );
  }

  const label = busy === "starting" ? "Getting it ready"
    : busy === "switching" ? `Switch to ${NETWORK_NAMES[network!]} in your wallet`
    : busy === "batch" ? "Confirm in your wallet"
    : busy === "landing" ? "Waiting for your wallet to send it"
    : busy === "approving" ? "1 of 2: allow USDC in your wallet"
    : busy === "confirming" ? "Waiting for the allowance to confirm"
    : busy === "burning" ? (needsAllowance ? "2 of 2: confirm the deposit" : "Confirm in your wallet")
    : problem ?? `Deposit ${usd6(a)}`;
  const signatures = !a || !needsAllowance || batchable === null ? null
    : batchable ? "One signature: your wallet allows the USDC and deposits it together."
    : "Two signatures: first allow USDC, then the deposit. The second waits until the first has landed.";
  const empty = !!rows && NETWORKS.every((n) => (rows[n]?.usdc6 ?? 0n) === 0n);

  return (
    <>
      <div className="wallet-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {typeof wallet.meta.icon === "string" ? <img className="wallet-icon" src={wallet.meta.icon} alt="" width={22} height={22} /> : null}
        <span className="wallet-name">{wallet.meta.name}</span>
        <span className="addr">{shortAddress(wallet.address)}</span>
        {external.length > 1 ? (
          <button type="button" className="text-action is-quiet" onClick={() => setChosen(external[(external.indexOf(wallet) + 1) % external.length].address)}>Other wallet</button>
        ) : (
          <button type="button" className="text-action is-quiet" onClick={() => connectWallet({ walletChainType: "ethereum-only" })}>Change</button>
        )}
      </div>
      <NetworkPicker
        label="From"
        value={network}
        onChange={(n) => { setNetwork(n); setErr(null); }}
        options={NETWORKS.map((n) => ({
          value: n,
          name: NETWORK_NAMES[n],
          mark: <ChainMark chain={n} size={26} className="choice-mark" />,
          amount6: rows ? rows[n]?.usdc6 ?? null : null,
          note: rows && !rows[n] ? "Can't read it now" : undefined,
          disabled: !!rows && (rows[n]?.usdc6 ?? 0n) === 0n,
        }))}
      />
      {empty ? <p className="field-note">No USDC on these networks in this wallet yet.</p> : null}
      {network ? (
        <>
          <AmountField value={amount} onChange={(v) => { setAmount(v); setErr(null); }} max6={has?.usdc6 ?? null} autoFocus />
          {quote && a ? <QuoteFacts quote={quote} landsLabel="Lands in your balance" /> : null}
          {signatures ? <p className="t-small sn-line">{signatures}</p> : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
        </>
      ) : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      {network ? (
        <div className="actions">
          <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || !!busy || undefined} aria-busy={!!busy || undefined} onClick={submit}>
            {busy ? <span className="spin" aria-hidden /> : null}
            {label}
          </button>
        </div>
      ) : null}
    </>
  );
}

/* ── Send: out of the balance, to anyone on Solana or on an EVM network, or as any coin anywhere through NEAR Intents ── */

type SendTo = "solana" | "evm" | "near";
const SEND_TO: TabOption<SendTo>[] = [
  { value: "solana", label: <span className="tab-mark"><NetworkMark chain="solana" size={18} />Solana</span> },
  { value: "evm", label: <span className="tab-mark"><ChainMark chain="ethereum" size={18} /><span>EVM<span className="tab-more"> wallet</span></span></span> },
  { value: "near", label: <span className="tab-mark"><NearIntentsMark size={18} /><span>NEAR<span className="tab-more"> Intents</span></span></span> },
];

function SendDialog({ open, onClose, onStarted, onDeposit }: { open: boolean; onClose: () => void; onStarted: (id: string) => void; onDeposit: () => void }) {
  const b = useBunker();
  const [where, setWhere] = useState<SendTo>("solana");
  const line = where === "near" ? "From your balance, as any coin on any network." : "USDC from your balance, to anyone.";
  return (
    <Dialog open={open} onClose={onClose} title="Send" line={line}>
      {b.balance6 === 0n ? <EmptyBalance then="send" onDeposit={onDeposit} onStarted={onStarted} /> : (
        <>
          <Tabs value={where} options={SEND_TO} onChange={setWhere} label="Send to" fill className="send-to" />
          {where === "evm" ? <EvmSend open={open} onStarted={onStarted} />
            : where === "near" ? <NearSend open={open} onStarted={onStarted} />
            : <SolanaSend open={open} onStarted={onStarted} />}
        </>
      )}
    </Dialog>
  );
}

/** The submit every send form shares: start the move, follow it. */
function useStart(onStarted: (id: string) => void) {
  const b = useBunker();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const start = async (body: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await b.api<{ move: MoveView }>("/api/moves", { body });
      b.track(r.move);
      onStarted(r.move.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start this. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return { busy, err, setErr, start };
}

/** To any Solana address: one USDC transfer. */
function SolanaSend({ open, onStarted }: { open: boolean; onStarted: (id: string) => void }) {
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const target = to.trim();
  const goodTo = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(target);
  const { quote, error, blocked } = useQuote("solsend", goodTo ? amount : "", undefined, goodTo ? target : undefined);
  const { busy, err, setErr, start } = useStart(onStarted);
  useEffect(() => { if (!open) { setAmount(""); setTo(""); setErr(null); } }, [open, setErr]);

  const a = typed6(amount);
  const problem = !goodTo ? (target ? "Check the address" : "Enter a Solana address") : !a ? "Enter an amount" : blocked ?? (!quote ? "Checking fees" : null);
  const submit = () => { if (!problem && a) void start({ kind: "solsend", to: target, amount: unitsToDecimal(a, 6) }); };

  return (
    <>
      <label className="field">
        <span className="field-label">Solana address</span>
        <input className="input" placeholder="Their wallet's address" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} autoComplete="off" data-autofocus="" />
      </label>
      <AmountField value={amount} onChange={setAmount} max6={quote?.max6 ? BigInt(quote.max6) : null} />
      {quote && a ? <QuoteFacts quote={quote} landsLabel="They receive" /> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {problem ?? `Send ${usd6(a)}`}
        </button>
      </div>
    </>
  );
}

/** To any EVM address, through Circle Fast. */
function EvmSend({ open, onStarted }: { open: boolean; onStarted: (id: string) => void }) {
  const [network, setNetwork] = useState<Network>("arbitrum");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const { quote, error, blocked } = useQuote("send", amount, network);
  const { busy, err, setErr, start } = useStart(onStarted);
  useEffect(() => { if (!open) { setAmount(""); setTo(""); setErr(null); } }, [open, setErr]);

  const a = typed6(amount);
  const goodTo = isAddress(to.trim(), { strict: false }) && !/^0x0{40}$/i.test(to.trim());
  const problem = !goodTo ? (to.trim() ? "Check the address" : "Enter an address") : !a ? "Enter an amount" : blocked ?? (!quote ? "Checking fees" : null);
  const submit = () => { if (!problem && a) void start({ kind: "send", network, to: to.trim(), amount: unitsToDecimal(a, 6) }); };

  return (
    <>
      <NetworkChoice value={network} onChange={setNetwork} label="To" />
      <label className="field">
        <span className="field-label">Address</span>
        <input className="input" placeholder="0x…" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} autoComplete="off" data-autofocus="" />
      </label>
      <AmountField value={amount} onChange={setAmount} max6={quote?.max6 ? BigInt(quote.max6) : null} />
      {quote && a ? <QuoteFacts quote={quote} landsLabel="They receive" /> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {problem ?? `Send ${usd6(a)}`}
        </button>
      </div>
    </>
  );
}

/* ── Top up and withdraw: between the balance and Hyperliquid ── */

/** Moves that bring money into the balance. */
const INBOUND = new Set<MoveView["kind"]>(["deposit", "sldeposit", "withdraw", "pmwithdraw", "ptwithdraw", "dvwithdraw", "ocwithdraw"]);

/**
 * An empty balance has one thing to do first: deposit. If a deposit is already on its way, say so and offer to show it
 * instead.
 */
function EmptyBalance({ then, onDeposit, onStarted }: { then: string; onDeposit: () => void; onStarted: (id: string) => void }) {
  const b = useBunker();
  const coming = b.moves.find((m) => INBOUND.has(m.kind) && isActive(m));
  return (
    <>
      <p className="t-body">
        {coming
          ? `Money is on its way into your balance. You can ${then} once it lands.`
          : `Your balance is empty. Deposit from any wallet first, then ${then} from it.`}
      </p>
      <div className="actions">
        {coming ? (
          <button type="button" className="pill pill-ink pill-lg pill-full" onClick={() => onStarted(coming.id)}>See where it is</button>
        ) : (
          <button type="button" className="pill pill-ink pill-lg pill-full" onClick={onDeposit}>Deposit</button>
        )}
      </div>
    </>
  );
}

/** What the balance holds, for a form that spends it. */
const inBalance = (b: { balance6: bigint | null }) => (b.balance6 == null ? null : `${usd6(b.balance6)} in your balance`);

function VenueDialog({ kind, open, onClose, onStarted, onDeposit }: { kind: "topup" | "withdraw"; open: boolean; onClose: () => void; onStarted: (id: string) => void; onDeposit?: () => void }) {
  const b = useBunker();
  const [amount, setAmount] = useState("");
  const { quote, error, blocked } = useQuote(kind, amount);
  const { busy, err, setErr, start } = useStart(onStarted);
  useEffect(() => { if (!open) { setAmount(""); setErr(null); } }, [open, setErr]);
  const a = typed6(amount);
  const problem = !a ? "Enter an amount" : blocked ?? (!quote ? "Checking fees" : null);
  const top = kind === "topup";
  const p = usePerps();
  // The most this can move right now (the balance, or what Hyperliquid can send), for Max.
  const [most6, setMost6] = useState<bigint | null>(null);
  const { api } = b;
  useEffect(() => {
    if (!open) { setMost6(null); return; }
    let dead = false;
    api<Quote>("/api/quote", { body: { kind, amount: "max" } }).then((q) => { if (!dead) setMost6(BigInt(q.amount6)); }, () => { if (!dead) setMost6(0n); });
    return () => { dead = true; };
  }, [open, kind, api]);
  const have = top
    ? inBalance(b)
    : most6 != null
      ? (most6 > 0n ? `Up to ${usd6(most6)} can leave Hyperliquid now, after its fees` : "Nothing is free to withdraw right now")
      : (p.account ? `${formatUsd(p.account.withdrawable)} on Hyperliquid` : null);
  const submit = () => { if (!problem && a) void start({ kind, amount: unitsToDecimal(a, 6) }); };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={top ? "Top up Hyperliquid" : "Withdraw from Hyperliquid"}
      line={top ? "From your balance into your trading account." : "Back into your balance."}
      host={top ? { who: "trader", pose: "working" } : { who: "chief", pose: "pouch" }}
    >
      {top && b.balance6 === 0n && onDeposit ? <EmptyBalance then="top up" onDeposit={onDeposit} onStarted={onStarted} /> : <>
      <AmountField value={amount} onChange={setAmount} max6={most6 ?? (quote?.max6 ? BigInt(quote.max6) : null)} autoFocus />
      {have ? <p className="field-note">{have}</p> : null}
      {quote && a ? <QuoteFacts quote={quote} landsLabel={top ? "Lands on Hyperliquid" : "Lands in your balance"} /> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      <div className="actions">
        <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
          {busy ? <span className="spin" aria-hidden /> : null}
          {problem ?? `${top ? "Top up" : "Withdraw"} ${usd6(a)}`}
        </button>
      </div>
      </>}
    </Dialog>
  );
}

/* ── Polymarket: between the balance and the Polymarket account ── */

/**
 * Adding to or withdrawing from Polymarket. Money passes through the account's own signer, which converts it to and
 * from pUSD in one transaction each way; the person sees one move.
 */
function PolymarketDialog({ kind, open, onClose, onStarted, onDeposit }: { kind: "pmdeposit" | "pmwithdraw"; open: boolean; onClose: () => void; onStarted: (id: string) => void; onDeposit?: () => void }) {
  const b = useBunker();
  const { api } = b;
  const add = kind === "pmdeposit";
  const going = b.moves.find((m) => (m.kind === "pmdeposit" || m.kind === "pmwithdraw") && isActive(m)) ?? null;
  const [amount, setAmount] = useState("");
  const { quote, error, blocked } = useQuote(kind, amount);
  const { busy, err, setErr, start } = useStart(onStarted);
  const [most6, setMost6] = useState<bigint | null>(null);
  useEffect(() => { if (!open) { setAmount(""); setErr(null); setMost6(null); } }, [open, setErr]);
  useEffect(() => {
    if (!open) return;
    let dead = false;
    api<Quote>("/api/quote", { body: { kind, amount: "max" } }).then((q) => { if (!dead) setMost6(BigInt(q.amount6)); }, () => { if (!dead) setMost6(0n); });
    return () => { dead = true; };
  }, [open, kind, api]);
  const a = typed6(amount);
  const problem = !a ? "Enter an amount" : blocked ?? (!quote ? "Checking fees" : null);
  const have = most6 == null ? null : add ? inBalance(b) : most6 > 0n ? `Up to ${usd6(most6)} can leave Polymarket now` : "Nothing is free to withdraw right now";
  const submit = () => { if (!problem && a) void start({ kind, amount: unitsToDecimal(a, 6) }); };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={add ? "Add to Polymarket" : "Withdraw from Polymarket"}
      line={add ? "From your balance into your Polymarket account." : "Back into your balance."}
      host={add ? { who: "trader", pose: "working" } : { who: "chief", pose: "pouch" }}
    >
      {going ? (
        // One move with the Polymarket account at a time: show the one on its way rather than refuse a second.
        <>
          <p className="t-body">{going.kind === "pmdeposit" ? `${usd6(going.amount6)} is on its way into Polymarket.` : `${usd6(going.amount6)} is on its way out of Polymarket.`} You can {add ? "add more" : "withdraw again"} once it lands.</p>
          <div className="actions">
            <button type="button" className="pill pill-ink pill-lg pill-full" onClick={() => onStarted(going.id)}>See where it is</button>
          </div>
        </>
      ) : add && b.balance6 === 0n && onDeposit ? <EmptyBalance then="add to Polymarket" onDeposit={onDeposit} onStarted={onStarted} /> : <>
        <AmountField value={amount} onChange={setAmount} max6={most6 ?? (quote?.max6 ? BigInt(quote.max6) : null)} autoFocus />
        {have ? <p className="field-note">{have}</p> : null}
        {quote && a ? <QuoteFacts quote={quote} landsLabel={add ? "Lands on Polymarket" : "Lands in your balance"} /> : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {err ? <p className="form-error" role="alert">{err}</p> : null}
        <div className="actions">
          <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
            {busy ? <span className="spin" aria-hidden /> : null}
            {problem ?? `${add ? "Add" : "Withdraw"} ${usd6(a)}`}
          </button>
        </div>
      </>}
    </Dialog>
  );
}

/* ── Accounts of their own (Options, Papertrade): between the balance and the account ── */

type AccountKind = "ptdeposit" | "ptwithdraw" | "dvdeposit" | "dvwithdraw";
const ACCOUNT_KINDS: AccountKind[] = ["ptdeposit", "ptwithdraw", "dvdeposit", "dvwithdraw"];
/** Each account's words: its name, what the account is called in a sentence, and which way the money goes. */
const ACCOUNTS: Record<AccountKind, { name: string; account: string; add: boolean; pair: AccountKind }> = {
  ptdeposit: { name: "Papertrade", account: "Papertrade account", add: true, pair: "ptwithdraw" },
  ptwithdraw: { name: "Papertrade", account: "Papertrade account", add: false, pair: "ptdeposit" },
  dvdeposit: { name: "Options", account: "options account", add: true, pair: "dvwithdraw" },
  dvwithdraw: { name: "Options", account: "options account", add: false, pair: "dvdeposit" },
};

/**
 * Adding to or withdrawing from an account of its own (Options, Papertrade). However many hops the money takes, the
 * person sees one move, and one at a time per account.
 */
function AccountDialog({ kind, open, onClose, onStarted, onDeposit }: { kind: AccountKind; open: boolean; onClose: () => void; onStarted: (id: string) => void; onDeposit?: () => void }) {
  const b = useBunker();
  const { api } = b;
  const v = ACCOUNTS[kind];
  const add = v.add;
  const going = b.moves.find((m) => (m.kind === kind || m.kind === v.pair) && isActive(m)) ?? null;
  const [amount, setAmount] = useState("");
  const { quote, error, blocked } = useQuote(kind, open ? amount : "");
  const { busy, err, setErr, start } = useStart(onStarted);
  const [most6, setMost6] = useState<bigint | null>(null);
  useEffect(() => { if (!open) { setAmount(""); setErr(null); setMost6(null); } }, [open, setErr]);
  useEffect(() => {
    if (!open) return;
    let dead = false;
    api<Quote>("/api/quote", { body: { kind, amount: "max" } }).then((q) => { if (!dead) setMost6(BigInt(q.amount6)); }, () => { if (!dead) setMost6(0n); });
    return () => { dead = true; };
  }, [open, kind, api]);
  const a = typed6(amount);
  const problem = !a ? "Enter an amount" : blocked ?? (!quote ? "Checking fees" : null);
  const have = most6 == null ? null : add ? inBalance(b) : most6 > 0n ? `Up to ${usd6(most6)} is free to leave ${v.name} now` : "Nothing is free to withdraw right now";
  const submit = () => { if (!problem && a) void start({ kind, amount: unitsToDecimal(a, 6) }); };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={add ? `Add to ${v.name}` : `Withdraw from ${v.name}`}
      line={add ? `From your balance into your ${v.account}.` : "Back into your balance."}
      host={add ? { who: "trader", pose: "working" } : { who: "chief", pose: "pouch" }}
    >
      {going ? (
        // One move with the account at a time: show the one on its way rather than refuse a second.
        <>
          <p className="t-body">{ACCOUNTS[going.kind as AccountKind]?.add ? `${usd6(going.amount6)} is on its way into ${v.name}.` : `${usd6(going.amount6)} is on its way out of ${v.name}.`} You can {add ? "add more" : "withdraw again"} once it lands.</p>
          <div className="actions">
            <button type="button" className="pill pill-ink pill-lg pill-full" onClick={() => onStarted(going.id)}>See where it is</button>
          </div>
        </>
      ) : add && b.balance6 === 0n && onDeposit ? <EmptyBalance then={`add to ${v.name}`} onDeposit={onDeposit} onStarted={onStarted} /> : <>
        <AmountField value={amount} onChange={setAmount} max6={most6 ?? (quote?.max6 ? BigInt(quote.max6) : null)} autoFocus />
        {have ? <p className="field-note">{have}</p> : null}
        {quote && a ? <QuoteFacts quote={quote} landsLabel={add ? `Lands in ${v.name}` : "Lands in your balance"} /> : null}
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {err ? <p className="form-error" role="alert">{err}</p> : null}
        <div className="actions">
          <button type="button" className="pill pill-ink pill-lg pill-full" aria-disabled={!!problem || busy || undefined} aria-busy={busy || undefined} onClick={submit}>
            {busy ? <span className="spin" aria-hidden /> : null}
            {problem ?? `${add ? "Add" : "Withdraw"} ${usd6(a)}`}
          </button>
        </div>
      </>}
    </Dialog>
  );
}

/* ── A move's journey ── */

function MoveDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  const b = useBunker();
  const [shownId, setShownId] = useState<string | null>(id);
  useEffect(() => { if (id) setShownId(id); }, [id]);
  // The last word on this move stays up if one read of the list comes back without it: the person closes this.
  const live = b.moves.find((x) => x.id === shownId) ?? null;
  const [last, setLast] = useState<MoveView | null>(null);
  useEffect(() => { if (live) setLast(live); }, [live]);
  const m = live ?? (last && last.id === shownId ? last : null);
  const [busy, setBusy] = useState(false);

  const retry = async () => {
    if (!m || busy) return;
    setBusy(true);
    try {
      const r = await b.api<{ move: MoveView }>(`/api/moves/${m.id}`, { body: { action: "retry" } });
      b.track(r.move);
    } finally {
      setBusy(false);
    }
  };

  const pose = !m ? "idle" : m.status === "done" ? "cheer" : m.status === "failed" ? "shrug" : "box";
  return (
    <Dialog
      open={!!id && !!m}
      onClose={onClose}
      title={m ? moveTitle(m) : ""}
      line={m ? (m.status === "done" ? (m.dest?.back && m.note ? m.note : "Done.") : m.status === "failed" ? (m.near ? "It couldn't go through." : m.stops.some((x) => x.state === "stopped") ? "It stopped partway." : m.note ?? "This stopped.") : m.status === "waiting" ? (m.near ? "Send it from any wallet or exchange." : "Waiting for your wallet.") : "On its way. You can close this; it keeps going.") : null}
      host={{ who: "chief", pose: m?.dest?.back ? "shrug" : pose }}
    >
      {m ? (
        <>
          {m.near && m.status === "waiting" ? <NearDepositBox near={m.near} /> : null}
          <Journey move={m} />
          {m.near ? <NearSums move={m} near={m.near} /> : <MoveSums move={m} />}
          <div className="actions">
            {m.status === "failed" && m.retryable ? (
              <button type="button" className="pill pill-ink" aria-busy={busy || undefined} onClick={retry}>{busy ? <span className="spin" aria-hidden /> : null}Try again</button>
            ) : (
              <button type="button" className="pill pill-tone" onClick={onClose}>Close</button>
            )}
          </div>
        </>
      ) : null}
    </Dialog>
  );
}
