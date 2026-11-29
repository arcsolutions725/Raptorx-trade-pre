import type { Metadata } from "next";
import ExchangeView from "./_components/ExchangeView";

export const metadata: Metadata = {
  title: "Exchange",
  description:
    "Swap tokens on Base in one step. Pick a token from Markets, or search for it there, and read what's new for it before you buy.",
};

const first = (v: string | string[] | undefined): string | null =>
  (Array.isArray(v) ? v[0] : v)?.trim() || null;

/**
 * design/exchange.html: Markets (Base tokens) on the left, the swap in the middle, What's New for
 * the token being bought on the right. `?to=<contract>` preselects that token (`hrefForExchange`).
 */
export default async function ExchangePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  return <ExchangeView initialTo={first(sp.to)} initialChain={first(sp.chain)} />;
}
