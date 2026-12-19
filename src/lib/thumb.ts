/** Venue and token-logo image hosts /api/thumb will fetch. */
export const THUMB_HOSTS = [
  "dexscreener.com",
  "coingecko.com",
  "geckoterminal.com",
  "amazonaws.com",
  "cloudfront.net",
  "limitless.exchange",
  "predict.fun",
  "polkamarkets.com",
  "myriad.markets",
  "myriadprotocol.com",
  "imagedelivery.net",
  "polymarket.com",
  "kalshi.com",
];

/** Claw token-table logo src for a token without a logo: the chat draws the screener's monogram badge instead. */
export const NO_LOGO_SRC = "#monogram";

export const isThumbHost = (host: string) =>
  THUMB_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));

/** Resized square thumbnail URL for a venue image; other URLs come back unchanged. */
export function thumbUrl(src: string, px: number): string {
  try {
    const u = new URL(src);
    if (u.protocol !== "https:" || !isThumbHost(u.hostname)) return src;
  } catch {
    return src;
  }
  return `/api/thumb?w=${Math.round(px)}&u=${encodeURIComponent(src)}`;
}
