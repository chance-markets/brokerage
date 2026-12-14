import type { CSSProperties } from "react";

/** VIP levels and achievement ranks share the same order, material names and palette. */
export const profileRanks = [
  ["Standard", "#6b6b72", "#d9d9db"], ["Copper", "#925736", "#f1bd9b"], ["Silver", "#485768", "#c1d5e9"],
  ["Gold", "#905511", "#ffcf70"], ["Jade", "#006047", "#83e2c6"], ["Aquamarine", "#125f92", "#90d8fe"],
  ["Sapphire", "#2849b8", "#97baff"], ["Amethyst", "#6744a2", "#cdadff"], ["Ruby", "#9f2d46", "#ffb5a7"],
  ["Pearl", "#57549a", "#dbd3ff"], ["Onyx", "#79501c", "#fdd28a"],
] as const;

export const rankStyle = (n: number) => ({ "--tint": profileRanks[n][1], "--gem": profileRanks[n][2] } as CSSProperties);

/** Progress within the current rank. The final rank stays full. */
export function rankProgress(value: number, start: number, end?: number): number {
  return end === undefined ? 100 : Math.floor(100 * (value - start) / (end - start));
}
