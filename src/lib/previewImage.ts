/**
 * Origin for link-preview images (og:image / twitter:image). X fetches them by absolute URL, so they must
 * come from the deployment that serves them: Vercel's VERCEL_PROJECT_PRODUCTION_URL (set on every Vercel
 * build, e.g. raptorx.trade live, raptorx-trade-pre-seven.vercel.app on staging). Elsewhere
 * NEXT_PUBLIC_SITE_URL, then the live site.
 */
export function previewImageOrigin(): string {
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, "").replace(/\/$/, "")}`;
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  return site ? site.replace(/\/$/, "") : "https://raptorx.trade";
}

export const OG_IMAGE_PATH = "/images/og-image.jpg";
