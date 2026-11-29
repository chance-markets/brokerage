/**
 * Derive (v3) as it's deployed: options on ETH, BTC and more, matched off chain and settled in batches on Ethereum.
 * Pinned from Derive's docs and SDKs and checked against its live servers and the chain (domain separator, contract
 * code, a withdrawal hashed byte for byte by Derive's own debug endpoint).
 */
export const DERIVE = {
  httpUrl: "https://api.derive.xyz/v3",
  wsUrl: "wss://api.derive.xyz/v3/ws",
  chainId: 1,
  /** The signing domain's verifyingContract (the v2 matching contract's address, kept as a constant). */
  matching: "0xeB8d770ec18DB98Db922E9D83260A585b9F0DeAD",
  domainSeparator: "0xda616dfabb88681b08e1592820a41d55ddc62d68de110e327ae99d734506fe19",
  modules: {
    trade: "0xB8D20c2B7a1Ad2EE33Bc50eF10876eD3035b5e7b",
    withdraw: "0x9d0E8f5b25384C7310CB8C6aE32C8fbeb645d083",
    setSessionKey: "0xe330CF64ff6EbF41699aad344Cb21d78db1D2bb6",
    transfer: "0x01259207A40925b794C8ac320456F7F6c8FE2636",
  },
  contracts: {
    /** Deposit addresses: getDepositAddress(owner, subaccountId, managerId). */
    slowDeposit: "0xB8B9bE9497811B11B7a7b93Eb446b5e73F8732ff",
  },
  usdc: { asset: "0x57B03E14d409ADC7fAb6CFc44b5886CAD2D5f02b", erc20: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
  /**
   * The account's home: ETH and BTC options, margined standard (manager 1, the PRIME universe), USDC as collateral.
   * Deposits land here and withdrawals leave from here; each other pool of options trades from a subaccount of its own.
   */
  manager: 1,
  homeUniverse: 1,
  /** Anything under this never reaches the account (Derive gives it to its security fund). */
  minDeposit6: 10_000_000n,
  keyDays: 30,
} as const;

