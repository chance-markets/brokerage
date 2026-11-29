"use client";

import { useEffect, useState } from "react";
import { useConnectWallet } from "@privy-io/react-auth";
import { useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { IconCheck, IconCopy } from "@/components/kit/house-icons";
import { NetworkMark } from "@/components/kit/Marks";
import { Skeleton } from "@/components/kit/Skeleton";
import { ApiError, useBunker } from "@/components/providers/BunkerProvider";
import { shortAddress, unitsToDecimal } from "@/lib/format";
import type { MoveView } from "@/lib/moves";
import { AmountField, QuoteFacts, typed6, usd6, useQuote } from "./money";

/** Privy's connect window for this tab: Solana wallets only, the best known first, then any other installed. */
const CONNECT = { walletChainType: "solana-only", walletList: ["phantom", "solflare", "backpack", "detected_solana_wallets"] } as const;

const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};

/** Wallet errors in words: a refusal is the person's choice, anything else is a calm retry. Nothing signed never lands. */
function walletWords(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e ?? "");
  if ((e as { code?: number } | null)?.code === 4001 || /reject|denied|cancel/i.test(m)) return "You cancelled in your wallet. Nothing moved.";
  if (e instanceof ApiError) return e.message;
  return "Your wallet couldn't sign this. Nothing moved.";
}

/** The account's own address on Solana: USDC sent to it from anywhere is in the balance as soon as it lands. */
function YourAddress() {
  const { wallet } = useBunker();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);
  if (!wallet) return null;
  const copy = () => navigator.clipboard?.writeText(wallet).then(() => setCopied(true), () => undefined);
  return (
    <div className="receive">
      <span className="t-small">Send USDC on Solana to your address</span>
      <code className="receive-addr">{wallet}</code>
      <div className="receive-foot">
        <span className="t-small">USDC only. It&apos;s in your balance as soon as it lands.</span>
        <button type="button" className="text-action" onClick={copy}>
          {copied ? <IconCheck /> : <IconCopy />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

/**
 * From Solana: the account's own address, for USDC sent from anywhere, or a Solana wallet the person connects
 * (Phantom, Solflare, Backpack…): see its USDC, deposit. The wallet signs only as the dollars' owner: Chance pays the
 * Solana fee, so it needs no SOL.
 */
export default function SolanaDeposit({ open, onStarted }: { open: boolean; onStarted: (id: string) => void }) {
  const b = useBunker();
  const { api } = b;
  const { wallets: connected } = useWallets();
  // Only wallets the person connects: Privy's own (the ones Brokerage makes for the account) are never deposited from.
  const wallets = connected.filter((w) => !(w.standardWallet as { isPrivyWallet?: boolean }).isPrivyWallet);
  const [chosen, setChosen] = useState<string | null>(null);
  // The wallet just connected is the one used.
  const { connectWallet } = useConnectWallet({ onSuccess: ({ wallet: w }) => setChosen(w.address) });
  const { signTransaction } = useSignTransaction();
  const wallet = wallets.find((w) => w.address === chosen) ?? wallets[0];
  const address = wallet?.address ?? null;
  const [held, setHeld] = useState<{ address: string; usdc6: bigint | null } | null>(null);
  const [amount, setAmount] = useState("");
  const { quote, error, blocked } = useQuote("sldeposit", wallet ? amount : "");
  const [busy, setBusy] = useState<null | "starting" | "signing" | "sending">(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setAmount(""); setErr(null); setBusy(null); }
  }, [open]);

  // What the wallet holds: USDC on Solana.
  useEffect(() => {
    if (!open || !address) return;
    let dead = false;
    setHeld(null);
    api<{ usdc6: string }>(`/api/sol?address=${address}`)
      .then((r) => { if (!dead) setHeld({ address, usdc6: BigInt(r.usdc6) }); })
      .catch(() => { if (!dead) setHeld({ address, usdc6: null }); });
    return () => { dead = true; };
  }, [open, address, api]);

  // undefined while it's read, null when it couldn't be.
  const has = held?.address === address ? held.usdc6 : undefined;
  const a = typed6(amount);
  const short = !!(a && has != null && a > has);
  const problem = !a ? "Enter an amount" : short ? "Not that much USDC in this wallet" : blocked ?? (!quote ? "Checking fees" : null);

  const submit = async () => {
    if (busy || problem || !wallet || !a || !quote) return;
    setErr(null);
    setBusy("starting");
    try {
      const r = await api<{ move: MoveView; transaction: string }>("/api/moves", {
        body: { kind: "sldeposit", from: wallet.address, amount: unitsToDecimal(a, 6) },
      });
      b.track(r.move);
      setBusy("signing");
      const { signedTransaction } = await signTransaction({ transaction: fromBase64(r.transaction), wallet });
      setBusy("sending");
      const done = await api<{ move: MoveView }>(`/api/moves/${r.move.id}`, { body: { action: "signed", transaction: toBase64(signedTransaction) } });
      b.track(done.move);
      onStarted(r.move.id);
    } catch (e) {
      // Not signed, it can't land: the deposit cancels itself once it no longer could.
      setErr(walletWords(e));
      b.refresh();
    } finally {
      setBusy(null);
    }
  };

  if (!wallet) {
    return (
      <>
        <YourAddress />
        <p className="field-note">Or connect Phantom, Solflare, Backpack or any Solana wallet. No SOL needed.</p>
        <div className="actions">
          <button type="button" className="pill pill-ink pill-lg pill-full" onClick={() => connectWallet({ ...CONNECT, walletList: [...CONNECT.walletList] })}>Connect a wallet</button>
        </div>
      </>
    );
  }

  const label = busy === "signing" ? "Confirm in your wallet" : problem ?? `Deposit ${usd6(a)}`;

  return (
    <>
      <div className="wallet-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {wallet.standardWallet.icon ? <img className="wallet-icon" src={wallet.standardWallet.icon} alt="" width={22} height={22} /> : null}
        <span className="wallet-name">{wallet.standardWallet.name}</span>
        <span className="addr">{shortAddress(wallet.address)}</span>
        {wallets.length > 1 ? (
          <button type="button" className="text-action is-quiet" onClick={() => setChosen(wallets[(wallets.indexOf(wallet) + 1) % wallets.length].address)}>Other wallet</button>
        ) : (
          <button type="button" className="text-action is-quiet" onClick={() => connectWallet({ ...CONNECT, walletList: [...CONNECT.walletList] })}>Change</button>
        )}
      </div>
      <div className="field">
        <span className="field-label">From</span>
        <div className="choice is-static">
          <NetworkMark chain="solana" size={26} className="choice-mark" />
          <span className="choice-name">
            Solana
            <small className="choice-sub">{has === undefined ? <Skeleton w={64} h={13} /> : has === null ? "Can't read it now" : usd6(has)}</small>
          </span>
        </div>
      </div>
      {has === 0n ? <p className="field-note">No USDC on Solana in this wallet yet.</p> : (
        <>
          <AmountField value={amount} onChange={(v) => { setAmount(v); setErr(null); }} max6={has ?? null} autoFocus />
          {quote && a ? <QuoteFacts quote={quote} landsLabel="Lands in your balance" /> : null}
          {error ? <p className="form-error" role="alert">{error}</p> : null}
        </>
      )}
      {err ? <p className="form-error" role="alert">{err}</p> : null}
      {has !== 0n ? (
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
