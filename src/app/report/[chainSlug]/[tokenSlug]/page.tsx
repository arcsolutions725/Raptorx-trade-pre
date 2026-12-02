import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { normalizeTokenChain } from "@/lib/tokenChain";
import { fetchScreenerTokenOgData } from "@/lib/og/screenerTokenOg";
import ReportPageView from "./_components/ReportPageView";

type Props = {
  params: Promise<{ chainSlug: string; tokenSlug: string }>;
};

/** Token symbol / name for the title (DexScreener, same lookup as the token page's metadata). */
const tokenForTitle = cache(async (chainSlug: string, tokenSlug: string) => {
  const t = await fetchScreenerTokenOgData(chainSlug, tokenSlug);
  // without a DexScreener pair the helper falls back to the address and "RexScreener": no real name
  if (!t || t.name === "RexScreener") return null;
  return t;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { chainSlug, tokenSlug } = await params;
  if (!normalizeTokenChain(chainSlug) || !tokenSlug?.trim()) return { title: "Full Report" };
  const t = await tokenForTitle(chainSlug, tokenSlug);
  const symbol = (t?.symbol || "").replace(/^\$/, "").trim();
  const name = t?.name && t.name !== symbol ? t.name : symbol;
  return {
    title: symbol ? `${symbol} Full Report` : "Full Report",
    description: symbol
      ? `Rex Pilot's full report on ${name} (${symbol}) on ${t?.chainLabel || chainSlug}: what it is, community chatter, market data and a technical read, with the swap beside it.`
      : "Rex Pilot's full report on a token, with the swap beside it.",
    robots: { index: false, follow: true },
  };
}

/**
 * design/report.html: the Full Report page for a token (`/report/<chain>/<address>`, hrefForTokenReport).
 * Base tokens; a report saved before RaptorX was Base-only stays readable under its own chain.
 */
export default async function TokenReportPage({ params }: Props) {
  const { chainSlug, tokenSlug } = await params;
  const chain = normalizeTokenChain(chainSlug);
  let address = "";
  try {
    address = decodeURIComponent(tokenSlug || "").trim();
  } catch {
    address = "";
  }
  if (!chain || !address) notFound();
  return <ReportPageView key={`${chain}:${address}`} chain={chain} address={address} />;
}
