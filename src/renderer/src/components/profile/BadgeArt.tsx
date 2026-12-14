import { useId } from "react";
import type { Badge, BadgeId } from "@/lib/achievements";
import { profileRanks } from "@/lib/profile-ranks";

// Setting shadow, polished metal, highlight, enamel base, body and reflected light.
const finishes: Record<typeof profileRanks[number][0], [string, string, string, string, string, string]> = {
  Standard: ["#808188", "#bbbcc3", "#f7f7fa", "#82848c", "#b2b4be", "#e0e1e6"],
  Copper: ["#83503d", "#c48862", "#fff1dc", "#5b3227", "#975941", "#ffc085"],
  Silver: ["#465873", "#acbfd9", "#f3fcff", "#293e5c", "#6883a2", "#dbecff"],
  Gold: ["#8b4a0b", "#f4b044", "#fff4b7", "#853e08", "#db880d", "#ffe487"],
  Jade: ["#145345", "#52c096", "#e0fff0", "#003426", "#008d6b", "#8fffe4"],
  Aquamarine: ["#155b73", "#75cae4", "#e2ffff", "#114b72", "#359ed6", "#b0fbff"],
  Sapphire: ["#334e9f", "#85b8ff", "#eaffff", "#242f80", "#3b63d9", "#aadaff"],
  Amethyst: ["#612c87", "#cb93ed", "#fff2ff", "#422375", "#9051ce", "#e4caff"],
  Ruby: ["#852737", "#f68d80", "#fff0ce", "#68102d", "#d3354b", "#ffbeb5"],
  Pearl: ["#58518f", "#b4bbf0", "#ffffff", "#554c99", "#a29adb", "#d1f6ff"],
  Onyx: ["#78410c", "#efb95e", "#fff6cb", "#08080e", "#262433", "#ffdb94"],
};

// Solid, cut-out emblems stay legible on a small profile pin. All share a 48×48 die.
const emblems: Record<BadgeId, string> = {
  volume: "M5 11a19 8 0 1 0 38 0a19 8 0 1 0-38 0M5 19Q11 24 24 24T43 19V24C43 35 5 35 5 24ZM5 32Q11 37 24 37T43 32V37C43 48 5 48 5 37Z",
  versatile: "M24 2L36 22H12ZM9 26H21V45H1ZM27 26H39L47 45H27Z",
  spot: "M24 2A22 22 0 1 0 24 46A22 22 0 1 0 24 2M24 8A16 16 0 1 0 24 40A16 16 0 1 0 24 8M24 11L35 24L24 37L13 24Z",
  perps: "M1 18L13 3L25 18H17V38H9V18ZM47 30L35 45L23 30H31V10H39V30Z",
  predictions: "M25 4A20 20 0 1 0 44 24H37A13 13 0 1 1 25 11ZM24 19L33 10V5L41 1V8H48L43 16H38L29 25A6 6 0 1 1 24 19Z",
  stars: "M18 7Q20 24 36 26Q20 29 18 46Q15 29 0 26Q15 24 18 7ZM36 0Q37 10 46 11Q37 13 36 22Q34 13 26 11Q34 10 36 0ZM38 30Q39 37 46 38Q39 39 38 46Q37 39 30 38Q37 37 38 30Z",
  signature: "M24 1C30 1 31 12 35 14C40 16 48 15 48 21C48 26 40 29 39 33C38 38 42 46 36 47C31 48 28 42 24 42C20 42 17 48 12 47C6 46 10 38 9 33C8 29 0 26 0 21C0 15 8 16 13 14C17 12 18 1 24 1ZM15 25a3 4.5 0 1 1 6 0a3 4.5 0 1 1-6 0M27 25a3 4.5 0 1 1 6 0a3 4.5 0 1 1-6 0",
  voice: "M24 4C11 4 2 12 2 23Q2 33 12 38L9 46L23 41C37 41 46 33 46 23S37 4 24 4ZM10 23a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0-6.6 0M21 23a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0-6.6 0M32 23a3.3 3.3 0 1 0 6.6 0a3.3 3.3 0 1 0-6.6 0",
  veteran: "M8 3H40V9H37Q37 19 29 24Q37 29 37 39H40V45H8V39H11Q11 29 19 24Q11 19 11 9H8ZM16 9Q16 15 19 17H29Q32 15 32 9ZM16 39L24 32L32 39Q32 31 24 27Q16 31 16 39Z",
  builder: "M24 1L44 12L24 23L4 12ZM3 17L21.5 27V47L3 36.5ZM45 17L26.5 27V47L45 36.5Z",
  host: "M24 5a8 8 0 1 1 0 16a8 8 0 1 1 0-16M24 25Q10 25 10 40Q24 46 38 40Q38 25 24 25M7 13a5 5 0 1 1 0 10a5 5 0 1 1 0-10M41 13a5 5 0 1 1 0 10a5 5 0 1 1 0-10M12 26Q6 29 6 37L0 35Q0 24 12 26M36 26Q42 29 42 37L48 35Q48 24 36 26",
  connector: "M2 19L44 3Q47 2 46 6L34 44Q33 47 30 44L19 32L36 13L15 28L2 23Q-1 21 2 19Z",
  trader: "M6 17H10V22H14V39H10V45H6V39H2V22H6ZM22 3H26V10H30V31H26V37H22V31H18V10H22ZM38 10H42V17H46V35H42V41H38V35H34V17H38Z",
  explorer: "M24 1A23 23 0 1 0 24 47A23 23 0 1 0 24 1M24 6A18 18 0 1 0 24 42A18 18 0 1 0 24 6M36 12L28 28L12 36L20 20ZM24 21a3 3 0 1 0 0 6a3 3 0 1 0 0-6",
  collector: "M10 3H38V8H47Q47 25 33 27Q31 31 27 32V38H35V44H13V38H21V32Q17 31 15 27Q1 25 1 8H10ZM6 13Q7 19 12 21L10 13ZM42 13Q41 19 36 21L38 13ZM24 8Q23 15 16 16Q23 17 24 24Q25 17 32 16Q25 15 24 8Z",
};

const round = "M0-51A51 51 0 1 1 0 51A51 51 0 1 1 0-51Z";
const cushion = "M-14-50Q0-60 14-50Q36-35 50-14Q60 0 50 14Q35 36 14 50Q0 60-14 50Q-36 35-50 14Q-60 0-50-14Q-35-36-14-50Z";
const brilliant = "M0-61C14-43 40-45 44-31C48-14 52-7 61 0C52 7 48 14 44 31C40 45 14 43 0 61C-14 43-40 45-44 31C-48 14-52 7-61 0C-52-7-48-14-44-31C-40-45-14-43 0-61Z";
const spark = "M0-8Q1-1 7 0Q1 1 0 8Q-1 1-7 0Q-1-1 0-8";

/** Three smooth stone cuts. The stamp stays the same as the material changes with each promotion. */
export function BadgeArt({ id, rank }: Badge) {
  const key = useId();
  const tier = profileRanks[rank][0];
  const [edge, metal, light, deep, body, gem] = finishes[tier];
  const high = rank >= 8;
  const shape = high ? brilliant : rank >= 4 ? cushion : round;
  const paint = (name: string) => `url(#${key}-${name})`;
  return <svg viewBox="-64 -64 128 128" className="badge-art" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={key + "-metal"} x1="13%" y1="0%" x2="86%" y2="100%">
        <stop stopColor={metal}/><stop offset=".18" stopColor={light}/><stop offset=".34" stopColor={metal}/>
        <stop offset=".49" stopColor={edge}/><stop offset=".64" stopColor={metal}/><stop offset=".81" stopColor={light}/>
        <stop offset=".96" stopColor={metal}/><stop offset="1" stopColor={edge}/>
      </linearGradient>
      <radialGradient id={key + "-stone"} cx="33%" cy="17%" r="90%">
        <stop stopColor={tier === "Onyx" ? "#777580" : gem}/>
        {tier === "Pearl" && <stop offset=".27" stopColor="#ffcdf5"/>}
        <stop offset=".44" stopColor={body}/>
        <stop offset=".93" stopColor={deep}/><stop offset="1" stopColor={body}/>
      </radialGradient>
      <linearGradient id={key + "-stamp"} x1="25%" y1="0%" x2="52%" y2="100%">
        <stop stopColor="white"/><stop offset=".55" stopColor={tier === "Onyx" ? light : "#fff"}/>
        <stop offset="1" stopColor={tier === "Onyx" ? metal : light}/>
      </linearGradient>
      <clipPath id={key + "-face"}><path d={shape} transform="scale(.81)"/></clipPath>
    </defs>
    <path d={shape} transform="translate(0 2.4)" fill={edge} stroke={edge} strokeWidth="1.5"/>
    <path d={shape} fill={paint("metal")} stroke={edge} strokeWidth="1.2"/>
    <path d={shape} transform="scale(.96)" fill="none" stroke={light} strokeWidth="1.3" opacity=".8"/>
    <path d={shape} transform="scale(.845)" fill={deep} stroke={light} strokeWidth="1.5"/>
    <path d={shape} transform="scale(.806)" fill={paint("stone")} stroke={edge} strokeWidth="1.5"/>
    <g clipPath={paint("face")}>
      <path d="M-50 10Q-18-28 45-16V-54H-50Z" fill="#fff" opacity=".18"/>
      <path d="M-38 12Q-8 52 38 14Q6 64-38 12Z" fill={gem} opacity=".22"/>
      {high && <path d="M0-50L18-32L0-35L-18-32ZM-44 0L-30-20L-35 0L-30 20ZM44 0L30-20L35 0L30 20ZM0 50L-18 32L0 35L18 32Z" fill={light} opacity=".38"/>}
    </g>
    <g fillRule="evenodd" transform="translate(-28 -29) scale(1.17)" strokeLinejoin="round">
      <path d={emblems[id]} fill={deep} transform="translate(0 2.2)" stroke={deep} strokeWidth="1.6" opacity=".65"/>
      <path d={emblems[id]} fill={paint("stamp")} stroke={light} strokeWidth=".8"/>
    </g>
    {!!rank && <path d={spark} transform="translate(-32 -32)" fill="#fff"/>}
    {high && <path d={spark} transform="translate(36 32) scale(.8)" fill="#fff"/>}
  </svg>;
}
