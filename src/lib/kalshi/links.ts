/**
 * Links to a Kalshi event on kalshi.com (pure, no I/O).
 *
 * kalshi.com event pages live at /markets/<series>/<slug>/<event>, all lowercase. The slug is Kalshi's own
 * name for the series ("elon-mars" for KXELONMARS) and isn't in their API. /markets/<series> always works:
 * kalshi.com redirects it to /markets/<series>/<slug>/<event of its choice> (checked 2026-12-11:
 * /markets/kxelonmars -> 307 /markets/kxelonmars/elon-mars/kxelonmars-99). So the server reads the slug from
 * that redirect once per series (/api/kalshi/web-url) and the button links to the exact event; until then,
 * or if kalshi.com doesn't answer, it links to the series page.
 */

const KALSHI_WEB = "https://kalshi.com";

/** Kalshi tickers: letters, digits, dots, dashes, underscores (KXFEDDECISION-27MAR, KXBTCD-25DEC1117). */
export function isKalshiTicker(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(value);
}

/** The series page (kalshi.com picks the event). */
export function kalshiSeriesUrl(seriesTicker: string): string {
  return `${KALSHI_WEB}/markets/${encodeURIComponent(seriesTicker.toLowerCase())}`;
}

/** The exact event page. */
export function kalshiEventUrl(seriesTicker: string, slug: string, eventTicker: string): string {
  return `${KALSHI_WEB}/markets/${encodeURIComponent(seriesTicker.toLowerCase())}/${encodeURIComponent(slug)}/${encodeURIComponent(eventTicker.toLowerCase())}`;
}

/**
 * The series slug from kalshi.com's redirect of /markets/<series> (a path or a full kalshi.com URL), or null
 * when the redirect isn't an event page of that series.
 */
export function parseKalshiSeriesSlug(location: string | null | undefined, seriesTicker: string): string | null {
  if (!location) return null;
  const m = /^(?:https?:\/\/(?:www\.)?kalshi\.com)?\/markets\/([^/?#]+)\/([^/?#]+)\/[^/?#]+\/?(?:[?#].*)?$/i.exec(location.trim());
  if (!m) return null;
  if (decodeURIComponent(m[1]).toLowerCase() !== seriesTicker.toLowerCase()) return null;
  const slug = decodeURIComponent(m[2]).toLowerCase();
  return /^[a-z0-9-]{1,100}$/.test(slug) ? slug : null;
}
