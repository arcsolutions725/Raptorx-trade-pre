/**
 * Rex Predictions in "All" mode: one category chip, three venues with their own category names.
 *
 * Each venue is asked only for a category it has. Before, a venue without the chip's category got no
 * filter at all and sent its whole list: tapping "Climate and Weather" showed Limitless's Bitcoin markets,
 * and Kalshi was asked for "Climate" (not a Kalshi category), so its climate markets never came.
 */

/** Category name → tags / slugs, as the venues' category hooks return them. */
export type VenueCategories = Record<string, unknown>;

export type AllModeLists = {
  kalshi: VenueCategories;
  polymarket: VenueCategories;
  limitless: VenueCategories;
};

/** What to ask each venue for. null = the venue has nothing in this category: leave it out. */
export type AllModeCategory = {
  /** Kalshi's own category name ("Climate and Weather"). */
  kalshi: string | null;
  /** A Polymarket tag slug. */
  polymarket: string | null;
  /** A Limitless category slug. */
  limitless: string | null;
};

const norm = (s: string) => s.toLowerCase().trim();

/** Same topic, another venue's name for it (normalized names). */
const KALSHI_ALIASES: Record<string, string> = {
  finance: "financials",
  economy: "economics",
  sport: "sports",
  tech: "science and technology",
  culture: "entertainment",
};

const POLYMARKET_ALIASES: Record<string, string> = {
  "climate and weather": "weather",
  companies: "business",
  economics: "economy",
  financials: "finance",
  entertainment: "pop-culture",
  "science and technology": "tech",
  mentions: "mention-markets",
  culture: "pop-culture",
  sport: "sports",
};

const LIMITLESS_ALIASES: Record<string, string> = {
  sports: "sport",
  financials: "finance",
};

/** The venue's own key for a normalized category name, or null. */
function keyOf(list: VenueCategories, name: string): string | null {
  for (const key of Object.keys(list)) if (norm(key) === name) return key;
  return null;
}

function firstSlug(list: VenueCategories, key: string): string | null {
  const v = list[key];
  return Array.isArray(v) && typeof v[0] === "string" && v[0] ? v[0] : null;
}

/** A Limitless slug for the name: its category by name or slug, or an alias. */
function limitlessSlug(list: VenueCategories, name: string): string | null {
  for (const n of [name, LIMITLESS_ALIASES[name]]) {
    if (!n) continue;
    const key = keyOf(list, n);
    if (key) return firstSlug(list, key);
    for (const k of Object.keys(list)) {
      const slug = firstSlug(list, k);
      if (slug && norm(slug) === n) return slug;
    }
  }
  return null;
}

export function resolveAllModeCategory(category: string, lists: AllModeLists): AllModeCategory {
  const name = norm(category);
  if (!name || name === "all") return { kalshi: null, polymarket: null, limitless: null };

  const kalshi = keyOf(lists.kalshi, name) ?? keyOf(lists.kalshi, KALSHI_ALIASES[name] ?? "");

  // Polymarket answers an unknown tag with no markets (never with everything), so a slug made from the
  // name is safe to try: "commodities", "health" and others are tags without being in its category list.
  const pmKey = keyOf(lists.polymarket, name);
  const polymarket =
    (pmKey && firstSlug(lists.polymarket, pmKey)) ||
    POLYMARKET_ALIASES[name] ||
    name.replace(/\s+/g, "-");

  return { kalshi, polymarket, limitless: limitlessSlug(lists.limitless, name) };
}
