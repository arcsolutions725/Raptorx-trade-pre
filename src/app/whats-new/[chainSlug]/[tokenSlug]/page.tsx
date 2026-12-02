import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { normalizeTokenChain } from "@/lib/tokenChain";
import { fetchScreenerTokenOgData } from "@/lib/og/screenerTokenOg";
import WhatsNewPageView from "./_components/WhatsNewPageView";

type Props = {
  params: Promise<{ chainSlug: string; tokenSlug: string }>;
};

const tokenForTitle = cache(async (chainSlug: string, tokenSlug: string) => {
  const t = await fetchScreenerTokenOgData(chainSlug, tokenSlug);
  if (!t || t.name === "RexScreener") return null;
  return t;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { chainSlug, tokenSlug } = await params;
  if (!normalizeTokenChain(chainSlug) || !tokenSlug?.trim()) return { title: "What's New" };
  const t = await tokenForTitle(chainSlug, tokenSlug);
  const symbol = (t?.symbol || "").replace(/^\$/, "").trim();
  return {
    title: symbol ? `What's New · ${symbol}` : "What's New",
    description: symbol
      ? `What's new on ${symbol}: Claw AI insights, the top posts on X, team updates and market moves, with a 1-click buy beside them.`
      : "What's new on a token: Claw AI insights and the top posts on X.",
    robots: { index: false, follow: true },
  };
}

/**
 * design/whats-new.html: the full What's New for a token (`/whats-new/<chain>/<address>`, hrefForWhatsNew), the
 * page the What's New popup's expand button opens.
 */
export default async function WhatsNewPage({ params }: Props) {
  const { chainSlug, tokenSlug } = await params;
  const chain = normalizeTokenChain(chainSlug);
  let address = "";
  try {
    address = decodeURIComponent(tokenSlug || "").trim();
  } catch {
    address = "";
  }
  if (!chain || !address) notFound();
  return <WhatsNewPageView key={`${chain}:${address}`} chain={chain} address={address} />;
}
