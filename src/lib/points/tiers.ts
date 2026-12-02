/** Reward tiers by points (same as the design's tiers.js). Pure. */
import type { TierKey } from "@/lib/contracts/trading";

export interface Tier {
  key: TierKey;
  name: string;
  min: number;
  /** Ring gradient, top to bottom. */
  from: string;
  to: string;
}

export const TIERS: readonly Tier[] = [
  { key: "hatchling", name: "Hatchling", min: 0, from: "#888786", to: "#454443" },
  { key: "fledgling", name: "Fledgling", min: 10_000, from: "#E2A06C", to: "#8A4A22" },
  { key: "talon", name: "Talon", min: 30_000, from: "#F1EEE8", to: "#8C8B8A" },
  { key: "raptor", name: "Raptor", min: 60_000, from: "#FFD670", to: "#B97E00" },
  { key: "apex", name: "Apex", min: 100_000, from: "#FF5A3A", to: "#9E0F1C" },
];

export function tierOf(points: number): Tier {
  return TIERS.reduce((t, x) => (points >= x.min ? x : t), TIERS[0]);
}

export function tierByKey(key: string | null | undefined): Tier {
  return TIERS.find((t) => t.key === key) ?? TIERS[0];
}

const ANIMALS = ["giraffe", "panda", "dragon", "falcon", "bear", "fox", "raven", "zebra", "eagle", "shark", "wolf", "tiger"];

/** The user's avatar: the animal in the username, else a stable pick (as in the app). */
export function avatarFor(username: string): string {
  const name = username.toLowerCase();
  const own = ANIMALS.find((a) => name.startsWith(a));
  if (own) return own;
  let h = 0;
  for (const c of username) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ANIMALS[h % ANIMALS.length];
}
