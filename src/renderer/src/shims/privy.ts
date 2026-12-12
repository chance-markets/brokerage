/**
 * Privy's wallet hooks, for Brokerage's money screens. A browser wallet (MetaMask, Phantom and the rest) lives in the
 * browser and never reaches this window, so none is ever connected here, and a choice that needs one opens Brokerage
 * in the browser, where the person's wallet is. Everything else on those screens works as it does on the web.
 */
import { DEFAULT_SERVER } from "@shared/contract";
import { useBunker } from "@/components/providers/BunkerProvider";

/** An EVM wallet the person connected: none, here. */
export interface ConnectedWallet {
  address: string;
  walletClientType?: string;
  meta: { name: string; icon?: string };
  getEthereumProvider(): Promise<unknown>;
  switchChain(chainId: number): Promise<void>;
}

export function useWallets(): { ready: boolean; wallets: ConnectedWallet[] } {
  return { ready: true, wallets: [] };
}

/** "Connect a wallet": Brokerage in the browser, signed in there as usual, where the wallet can be connected. */
export function useConnectWallet(_options?: { onSuccess?: (r: { wallet: { address: string } }) => void }): { connectWallet: (_o?: unknown) => void } {
  const b = useBunker();
  const site = b.session?.server ?? DEFAULT_SERVER;
  return { connectWallet: () => { void window.brokerage.openExternal(site); } };
}

/**
 * Exporting a key runs in Privy's own window, which only Brokerage in the browser has: Export opens Settings' Account
 * tab there, where the same wallet's Export does it.
 */
export function useExportWallet(): { exportWallet: (_o?: { address?: string }) => Promise<void> } {
  const b = useBunker();
  const site = b.session?.server ?? DEFAULT_SERVER;
  return { exportWallet: async () => { await window.brokerage.openExternal(`${site}/settings?tab=account`); } };
}
