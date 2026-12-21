/**
 * Public page for a shared PnL card (the link people post on X).
 *
 * The metadata makes X show the card image (summary_large_image). The image
 * comes from the card image endpoint, by absolute URL on this deployment.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TRADING_API } from "@/lib/contracts/trading";
import { siteUrl } from "@/lib/trading/config";
import PnlCardView from "./PnlCardView";

type Props = { params: Promise<{ id: string }> };

const CARD_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!CARD_ID_RE.test(id)) return { title: { absolute: "PnL card | RaptorX" } };
  // X crops link previews to 1.91:1, so the link shows the landscape version of the portrait card.
  // Absolute, from this deployment: the root layout's metadataBase can be another site (the live one on staging).
  const site = siteUrl();
  const image = `${site}${TRADING_API.pnlCardImage(id)}?format=og`;
  const title = "PnL card | RaptorX";
  const description = "A trade made on RaptorX. Trade Base tokens with RaptorX.";
  return {
    title: { absolute: title },
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "website", url: `${site}/pnl/${id}`, title, description, images: [{ url: image, width: 1200, height: 630 }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function PnlCardPage({ params }: Props) {
  const { id } = await params;
  if (!CARD_ID_RE.test(id)) notFound();
  return <PnlCardView id={id} />;
}
