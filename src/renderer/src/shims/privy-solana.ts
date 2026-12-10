/** Privy's Solana wallet hooks, for Brokerage's money screens: no browser wallet reaches this window (see ./privy). */
export { useExportWallet } from "./privy";

/** A Solana wallet the person connected: none, here. */
export interface ConnectedStandardSolanaWallet {
  address: string;
  standardWallet: { name: string; icon?: string; isPrivyWallet?: boolean };
}

export function useWallets(): { ready: boolean; wallets: ConnectedStandardSolanaWallet[] } {
  return { ready: true, wallets: [] };
}

export function useSignTransaction(): { signTransaction(i: { transaction: Uint8Array; wallet: ConnectedStandardSolanaWallet }): Promise<{ signedTransaction: Uint8Array }> } {
  return {
    signTransaction: async () => {
      throw new Error("Connect your wallet in Brokerage in the browser.");
    },
  };
}
