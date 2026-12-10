"use client";

/**
 * The wallets your money is in, for Settings, by what each is for: an address only shows once you open its row, with
 * the ways to see it on chain and to take its key elsewhere. Export runs in Privy's own window on its own domain:
 * Brokerage never sees a key. The desktop app has no Privy window, so there Export opens Settings in the browser,
 * where it does. Rows for a group of Settings; the same rows in the desktop app, signed in.
 */
import { useEffect, useState, type ReactNode } from "react";
import { useExportWallet } from "@privy-io/react-auth";
import { useExportWallet as useExportSolanaWallet } from "@privy-io/react-auth/solana";
import { Dialog } from "@/components/kit/Dialog";
import { IconCheck, IconCopy, IconNext, IconUpRight } from "@/components/kit/house-icons";
import { HyperliquidMark, NetworkMark, PolymarketMark } from "@/components/kit/Marks";
import { Skeleton } from "@/components/kit/Skeleton";
import { useBunker } from "@/components/providers/BunkerProvider";
import type { PmAccount } from "@/lib/pm/types";

interface Wallet {
  id: string;
  mark: ReactNode;
  name: string;
  /** What it's for, in a few words: the row says this, never the address. */
  sub: string;
  /** Where the address lives, for the label above it. */
  chain: string;
  address: string | null;
  links: { label: string; href: string }[];
  onExport?: () => Promise<void>;
}

/** The Polymarket account, once this sign-in has opened one (until then there's no row for it). */
function usePolymarket(): PmAccount | null {
  const { api, status } = useBunker();
  const [pm, setPm] = useState<PmAccount | null>(null);
  useEffect(() => {
    if (status !== "ready") return;
    let dead = false;
    api<PmAccount>("/api/pm/account").then((r) => { if (!dead) setPm(r); }, () => undefined);
    return () => { dead = true; };
  }, [api, status]);
  return pm;
}

export function Wallets() {
  const b = useBunker();
  const { exportWallet } = useExportWallet();
  const { exportWallet: exportSolana } = useExportSolanaWallet();
  const pm = usePolymarket();
  const [open, setOpen] = useState<string | null>(null);

  const wallets: Wallet[] = [
    {
      id: "wallet",
      mark: <NetworkMark chain="solana" size={28} />,
      name: "Brokerage wallet",
      sub: "Holds your balance",
      chain: "Solana",
      address: b.wallet,
      links: b.wallet ? [{ label: "Solscan", href: `https://solscan.io/account/${b.wallet}` }] : [],
      onExport: b.wallet ? () => exportSolana({ address: b.wallet! }) : undefined,
    },
    {
      id: "hyperliquid",
      mark: <HyperliquidMark size={28} />,
      name: "Hyperliquid wallet",
      sub: "Trades Perps",
      chain: "Arbitrum and HyperCore",
      address: b.trading,
      links: b.trading ? [
        { label: "Hyperliquid", href: `https://app.hyperliquid.xyz/explorer/address/${b.trading}` },
        { label: "Arbiscan", href: `https://arbiscan.io/address/${b.trading}` },
      ] : [],
      onExport: b.trading ? () => exportWallet({ address: b.trading! }) : undefined,
    },
    ...(pm?.wallet && pm.signer ? [{
      id: "polymarket",
      mark: <PolymarketMark size={28} />,
      name: "Polymarket account",
      sub: "Bets on Predictions",
      chain: "Polygon",
      address: pm.wallet,
      links: [
        { label: "Polymarket", href: `https://polymarket.com/profile/${pm.wallet}` },
        { label: "Polygonscan", href: `https://polygonscan.com/address/${pm.wallet}` },
      ],
      onExport: () => exportWallet({ address: pm.signer! }),
    }] : []),
  ];
  const shown = wallets.find((w) => w.id === open) ?? null;

  return (
    <>
      {wallets.map((w) => (
        <button key={w.id} type="button" className="row venue settings-row" onClick={() => setOpen(w.id)} disabled={!w.address}>
          <span className="row-mark">{w.mark}</span>
          <span className="row-text">
            <span className="row-name">{w.name}</span>
            <span className="row-sub">{w.address ? w.sub : <Skeleton w={140} h={14} />}</span>
          </span>
          <span className="row-end"><IconNext className="row-chev" /></span>
        </button>
      ))}
      <WalletDialog wallet={shown} onClose={() => setOpen(null)} />
    </>
  );
}

/** In the desktop app: Export opens the browser. */
const inApp = () => typeof window !== "undefined" && "brokerage" in window;

/** One wallet, opened: its address, where to see it on chain, and its key. */
function WalletDialog({ wallet, onClose }: { wallet: Wallet | null; onClose: () => void }) {
  // The last wallet stays on screen while the dialog closes.
  const [last, setLast] = useState<Wallet | null>(wallet);
  useEffect(() => { if (wallet) setLast(wallet); }, [wallet]);
  const w = wallet ?? last;
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setCopied(false); setErr(null); }, [wallet?.id]);
  const copy = () => {
    if (!w?.address) return;
    navigator.clipboard?.writeText(w.address).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }, () => undefined);
  };
  const exportKey = () => {
    setErr(null);
    w?.onExport?.().catch((e: unknown) => setErr(e instanceof Error && e.message ? `Privy couldn't open the export: ${e.message}` : "Privy couldn't open the export. Try again."));
  };
  return (
    <Dialog open={!!wallet} onClose={onClose} title={w?.name ?? ""}>
      {w ? (
        <>
          <div className="receive">
            <span className="t-small">{w.chain} address</span>
            <code className="receive-addr">{w.address}</code>
            <div className="receive-foot">
              <span className="settings-links">
                {w.links.map((l) => (
                  <a key={l.href} className="text-action is-out" href={l.href} target="_blank" rel="noopener noreferrer">
                    {l.label}
                    <IconUpRight />
                  </a>
                ))}
              </span>
              <button type="button" className="text-action" onClick={copy}>
                {copied ? <IconCheck /> : <IconCopy />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
          {w.onExport ? (
            <div className="actions">
              <button type="button" className="pill pill-tone pill-full" onClick={exportKey}>
                {inApp() ? <>Export key in your browser<IconUpRight /></> : "Export key"}
              </button>
            </div>
          ) : null}
          {err ? <p className="form-error" role="alert">{err}</p> : null}
        </>
      ) : null}
    </Dialog>
  );
}
