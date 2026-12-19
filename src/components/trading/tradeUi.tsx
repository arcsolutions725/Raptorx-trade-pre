"use client";
/**
 * Small pieces the trading screens share: the token mark, amounts, dates and links to the trade
 * and withdrawal history. Styles: styles/pages/trading.css.
 */
import { useState } from "react";
import clsx from "clsx";
import { NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS, type TokenInfo } from "@/lib/contracts/trading";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import "@/styles/pages/trading.css";

/** A decimal string cut to at most 6 significant decimals, for display only. */
export function shortAmount(amount: string): string {
  const [int, frac = ""] = amount.split(".");
  const grouped = /^\d+$/.test(int) ? BigInt(int).toLocaleString("en-US") : int;
  if (!frac) return grouped;
  const firstDigit = frac.search(/[1-9]/);
  if (firstDigit < 0) return grouped;
  const keep = int === "0" ? Math.min(frac.length, firstDigit + 5) : Math.min(frac.length, int.length > 3 ? 2 : 6);
  const out = frac.slice(0, keep).replace(/0+$/, "");
  return out ? `${grouped}.${out}` : grouped;
}

/** "$1,234.50", "<$0.01"; null when unknown. */
export function usdText(n: number | null | undefined): string | null {
  if (n == null) return null;
  if (n !== 0 && Math.abs(n) < 0.01) return "<$0.01";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A coin's price: two decimals from $1 up, two or three from $0.10, three significant digits below. */
export function priceText(n: number | null | undefined): string | null {
  if (n == null) return null;
  if (n === 0) return "$0.00";
  const digits: Intl.NumberFormatOptions =
    n >= 1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : n >= 0.1
        ? { minimumFractionDigits: 2, maximumFractionDigits: 3 }
        : { maximumSignificantDigits: 3 };
  return `$${n.toLocaleString("en-US", digits)}`;
}

/** "+$60.00", "−$5.10" */
export function pnlText(n: number | null | undefined): string | null {
  if (n == null) return null;
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n >= 0 ? "+" : "−"}$${abs}`;
}

/** "+40.00%" */
export function pctText(n: number | null | undefined): string | null {
  if (n == null) return null;
  return `${n >= 0 ? "+" : "−"}${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
}

export const toneOf = (n: number | null | undefined): "up" | "down" | undefined =>
  n == null || n === 0 ? undefined : n > 0 ? "up" : "down";

export const whenText = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });

/** "Nov 29" */
export const dayText = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export const shortAddress = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

function monogramBackground(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360} 38% 34%)`;
}

const OWN_LOGO: Record<string, string> = {
  [NATIVE_ETH_ADDRESS.toLowerCase()]: "/images/tokens/eth.webp",
  [WETH_BASE_ADDRESS.toLowerCase()]: "/images/tokens/weth.webp",
  [USDC_BASE_ADDRESS.toLowerCase()]: "/images/tokens/usdc.webp",
};
/** The token's logo (ours for ETH, WETH and USDC; DexScreener's image for the address when there's none). */
export const tokenLogo = (t: Pick<TokenInfo, "address" | "logoUrl">): string | null =>
  OWN_LOGO[t.address.toLowerCase()] ?? (t.logoUrl || dexScreenerTokenImageUrl("base", t.address) || null);

/** Token logo with the Base badge; initials until the image has loaded (or when there is none). */
export function TokenMark({ symbol, logo, className }: { symbol: string; logo?: string | null; className?: string }) {
  const [state, setState] = useState<{ src: string; ok: boolean } | null>(null);
  const loaded = !!logo && state?.src === logo && state.ok;
  const failed = !!logo && state?.src === logo && !state.ok;
  return (
    <span
      className={clsx("rx-avatar rx-avatar--token rx-tok", className)}
      style={{ background: loaded ? "var(--rx-surface-3)" : monogramBackground(symbol) }}
      aria-hidden="true"
    >
      {loaded ? null : symbol.slice(0, 2).toUpperCase()}
      {logo && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className={clsx("rx-tok__img", loaded && "is-in")}
          src={logo}
          alt=""
          // an image that was already cached is complete before onLoad is listened for
          ref={(el) => {
            if (el?.complete && el.naturalWidth > 0 && !loaded) setState({ src: logo, ok: true });
          }}
          onLoad={() => setState({ src: logo, ok: true })}
          onError={() => setState({ src: logo, ok: false })}
        />
      ) : null}
      <span className="rx-avatar__chain rx-tok__chain">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/images/brands/base.webp" alt="" />
      </span>
    </span>
  );
}
