import type { PuffAvatar } from "./profile";

// The indices are part of saved profiles. Append new choices without reordering these lists.
export const moods = ["Pose", "Smile", "Laugh", "Wink", "Sleepy", "Surprised"];
export const colors = [
  ["Twilight", "#2225ae", "#898dff"], ["Butter", "#ffcf64", "#fff3b9"], ["Blush", "#ffaabb", "#ffe2e2"], ["Ice", "#6fbaff", "#e2f6ff"],
  ["Mint", "#66d7bf", "#d4ffdd"], ["Lavender", "#ac91fc", "#eadfff"], ["Peach", "#ff9950", "#ffe0af"], ["Graphite", "#29292b", "#67686e"],
];
export const patterns = ["Stars", "Rays", "Checks", "Dots", "Stripes", "Plain"];

// Each faceless plate has a slightly different star. The box is its position as percentages of the artwork.
export const puffs = [
  { name: "Lilac", pose: "Waving", image: "profile-lilac", body: "pick-lilac", box: [26.95,39.71,45.7,42.58], color: 0, pattern: 0 },
  { name: "Tangerine", pose: "Jumping", image: "profile-tangerine", body: "pick-tangerine", box: [26.95,39.71,45.31,42.38], color: 3, pattern: 2 },
  { name: "Jade", pose: "Thinking", image: "profile-jade", body: "pick-jade", box: [26.76,38.73,45.9,42.58], color: 1, pattern: 1 },
  { name: "Bubblegum", pose: "Grinning", face: 7, body: "pick-bubblegum", box: [26.56,39.71,46.29,42.38], color: 5, pattern: 4 },
  { name: "Chief", pose: "Cheering", image: "chief-cheer", body: "chief", box: [25.78,37.5,46.88,42.97], color: 4, pattern: 0 },
  { name: "Scout", pose: "Cheering", image: "scout-cheer", body: "scout", box: [26.56,39.84,46.09,42.19], color: 2, pattern: 3 },
  { name: "Trader", pose: "Sleeping", image: "trader-asleep", body: "trader", box: [26.56,39.84,46.09,42.19], color: 7, pattern: 0 },
  { name: "Lime", pose: "Beaming", face: 6, body: "pick-lime", box: [26.37,39.52,46.68,42.58], color: 5, pattern: 2 },
];

export const presets: PuffAvatar[] = puffs.map(({color, pattern}, puff) => ({ puff, color, pattern, mood: 0, tilt: 0, flip: false }));
