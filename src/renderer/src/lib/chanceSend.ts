import { unitsToDecimal } from "./format";
import type { Identity } from "./profile";

/** The key pins the displayed public identity without disclosing an account id or wallet. */
export interface ChanceRecipient extends Identity {
  recipientKey: string;
}

export const usernameQuery = (text: string) => text.trim().replace(/^@/, "").toLowerCase();
export const usernamePrefix = /^[a-z0-9_]{1,20}$/;

/** Show every USDC decimal being authorized, even when the amount includes a fraction of a cent. */
export function transferDollars(units: string | bigint) {
  const [whole, fraction = ""] = unitsToDecimal(BigInt(units), 6).split(".");
  return "$" + BigInt(whole).toLocaleString("en-US") + "." + fraction.padEnd(2, "0");
}
