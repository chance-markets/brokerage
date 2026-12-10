/**
 * The nav's own glyphs, drawn on the house set's rules: 24 grid, chunky filled shapes, even-odd cut-outs, rounded
 * ends. The coin carries the Chance four-point star, the same star as the puffs' faces.
 */
import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...props }: P) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={size} height={size} aria-hidden {...props}>
      {children}
    </svg>
  );
}

/** The bunker: a dome with an arched door (home). */
export function IconBunker(props: P) {
  return (
    <Svg {...props}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M3.2 12.2a8.8 8.8 0 0 1 17.6 0v7.8c0 .7-.5 1.2-1.2 1.2H4.4c-.7 0-1.2-.5-1.2-1.2zM9.7 21.2v-4.6a2.3 2.3 0 0 1 4.6 0v4.6z"
      />
    </Svg>
  );
}

/** A coin stamped with the Chance star (crypto). */
export function IconCoin(props: P) {
  return (
    <Svg {...props}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M12 2.4a9.6 9.6 0 1 1 0 19.2a9.6 9.6 0 1 1 0-19.2zM12 6.6c.5 3.1 2.3 4.9 5.4 5.4c-3.1.5-4.9 2.3-5.4 5.4c-.5-3.1-2.3-4.9-5.4-5.4c3.1-.5 4.9-2.3 5.4-5.4z"
      />
    </Svg>
  );
}

/** Two coins: the starred one in front, another behind it, cut clear by an even gap (spot on many networks). */
export function IconCoins(props: P) {
  return (
    <Svg {...props}>
      <path fill="currentColor" d="M10.093 6.347A6 6 0 1 1 17.653 13.907A8.5 8.5 0 0 0 10.093 6.347z" />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M9.2 7.8a7 7 0 1 1 0 14a7 7 0 1 1 0-14zM9.2 10.8c.37 2.3 1.7 3.63 4 4c-2.3.37-3.63 1.7-4 4c-.37-2.3-1.7-3.63-4-4c2.3-.37 3.63-1.7 4-4z"
      />
    </Svg>
  );
}

/**
 * Two chat bubbles (Groups): the starred one in front with its tail, another behind it, cut clear by an even gap,
 * drawn like the two coins.
 */
export function IconGroups(props: P) {
  return (
    <Svg {...props}>
      <path fill="currentColor" d="M10.725 5.102A6 6 0 1 1 17.985 14.106A8.6 8.6 0 0 0 10.725 5.102z" />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M7.588 20.361A7 7 0 1 0 4.45 18.55Q2.4 22.2 7.588 20.361zM9.4 9.8c.33 2.07 1.53 3.27 3.6 3.6c-2.07.33-3.27 1.53-3.6 3.6c-.33-2.07-1.53-3.27-3.6-3.6c2.07-.33 3.27-1.53 3.6-3.6z"
      />
    </Svg>
  );
}

/** A sprout (earn). */
export function IconSprout(props: P) {
  return (
    <Svg {...props}>
      <rect x="11.1" y="9.6" width="1.8" height="12" rx=".9" fill="currentColor" />
      <path fill="currentColor" d="M11.6 13.4C6.6 13.6 3.4 10.7 3.3 5.9c4.9-.2 8.1 2.7 8.3 7.5z" />
      <path fill="currentColor" d="M12.4 11.2c.1-4.9 3.2-8 8.3-8.1c.1 5-3.1 8-8.3 8.1z" />
    </Svg>
  );
}

/** Three app tiles and the Chance star in the fourth corner (my apps). */
export function IconApps(props: P) {
  return (
    <Svg {...props}>
      <rect x="3.2" y="3.2" width="7.6" height="7.6" rx="2.2" fill="currentColor" />
      <rect x="3.2" y="13.2" width="7.6" height="7.6" rx="2.2" fill="currentColor" />
      <rect x="13.2" y="13.2" width="7.6" height="7.6" rx="2.2" fill="currentColor" />
      <path fill="currentColor" d="M17 2.6c.4 2.5 1.9 4 4.4 4.4c-2.5.4-4 1.9-4.4 4.4c-.4-2.5-1.9-4-4.4-4.4c2.5-.4 4-1.9 4.4-4.4z" />
    </Svg>
  );
}

/** The same bag with a puff's two eyes cut out: agents to take home (the marketplace of agents). */
export function IconMarket(props: P) {
  return (
    <Svg {...props}>
      <path fill="currentColor" d="M7.7 8.2V6.8a4.3 4.3 0 0 1 8.6 0v1.4h-1.8V6.8a2.5 2.5 0 0 0-5 0v1.4z" />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M5.4 8h13.2c.6 0 1.1.5 1.1 1.1l-.7 10.6c-.1.9-.8 1.5-1.7 1.5H6.7c-.9 0-1.6-.6-1.7-1.5L4.3 9.1C4.3 8.5 4.8 8 5.4 8zM9.8 12.8a1.1 1.4 0 1 0 0 2.8a1.1 1.4 0 1 0 0-2.8zM14.2 12.8a1.1 1.4 0 1 0 0 2.8a1.1 1.4 0 1 0 0-2.8z"
      />
    </Svg>
  );
}

/** A bag with a plus cut out (the app store). */
export function IconStore(props: P) {
  return (
    <Svg {...props}>
      <path fill="currentColor" d="M7.7 8.2V6.8a4.3 4.3 0 0 1 8.6 0v1.4h-1.8V6.8a2.5 2.5 0 0 0-5 0v1.4z" />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M5.4 8h13.2c.6 0 1.1.5 1.1 1.1l-.7 10.6c-.1.9-.8 1.5-1.7 1.5H6.7c-.9 0-1.6-.6-1.7-1.5L4.3 9.1C4.3 8.5 4.8 8 5.4 8zM11.2 12.4a.8.8 0 0 1 1.6 0v1.4h1.4a.8.8 0 0 1 0 1.6h-1.4v1.4a.8.8 0 0 1-1.6 0v-1.4H9.8a.8.8 0 0 1 0-1.6h1.4z"
      />
    </Svg>
  );
}
