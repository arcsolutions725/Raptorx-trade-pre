import type { Chain, TrendingToken } from "@/hooks/useTrendingTokens";

/** URL path segments for RexScreener chains. RaptorX supports Base only. */
export const SCREENER_CHAIN_SLUGS = ["base"] as const;

/** Chains RaptorX used to list: their old links redirect to Base (src/middleware.ts). */
export const LEGACY_CHAIN_SLUGS = [
  "solana",
  "robinhood",
  "bnb",
  "bsc",
  "ethereum",
  "monad",
] as const;

export type ScreenerChainSlug = (typeof SCREENER_CHAIN_SLUGS)[number];

export function isScreenerChainSlug(s: string): s is ScreenerChainSlug {
  return (SCREENER_CHAIN_SLUGS as readonly string[]).includes(
    s.toLowerCase() as ScreenerChainSlug
  );
}

/** Map URL slug → app `Chain` (API body). */
export function slugToChain(slug: string): Chain | null {
  const k = slug.toLowerCase();
  return isScreenerChainSlug(k) ? k : null;
}

/** RexScreener default page: Base trending (`/` is the marketing landing page; `/screener` redirects here). */
export const REX_SCREENER_ALL_HREF = "/base";

/** The header logo (and the RexScreener tab) asked to leave a token and show this list. */
let screenerListLeaveAt = 0;

/** Window event for that click: the list drops Golden / Pump Reports and shows the main screener. */
export const SCREENER_HOME_EVENT = "rx:screener-home";

export function markScreenerListLeave(): void {
  screenerListLeaveAt = Date.now();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SCREENER_HOME_EVENT));
}

/** True for a short moment after that click, so the token page is not put back in the address bar. */
export function isScreenerListLeave(): boolean {
  return Date.now() - screenerListLeaveAt < 2500;
}

/** Map `Chain` → single URL segment (`all` uses {@link REX_SCREENER_ALL_HREF}, not a chain slug). */
export function chainToSlug(chain: Chain): ScreenerChainSlug | null {
  return chain === "all" ? null : chain;
}

export function hrefForScreenerChain(chain: Chain): string {
  const seg = chainToSlug(chain);
  return seg ? `/${seg}` : REX_SCREENER_ALL_HREF;
}

/** True for any label of Base we might hold ("base", "8453"). */
export function isBaseChainId(raw?: string | number | null): boolean {
  const c = String(raw ?? "").trim().toLowerCase();
  return c === "base" || c === "8453";
}

/** Public token page for a generated report (`/base/0x…`); the screener when it isn't a Base token. */
export function hrefForScreenerToken(
  chain: Chain | string | null | undefined,
  address?: string | null,
): string {
  const addr = (address || "").trim();
  if (!isBaseChainId(chain) || !isEvmContractAddress(addr)) return REX_SCREENER_ALL_HREF;
  return `/base/${addr}`;
}

/** True when the token is on Base (the only chain RaptorX lists and trades). */
export function isBaseToken(
  t: Pick<TrendingToken, "chainId" | "tokenAddress"> | null | undefined,
): boolean {
  return (
    !!t && isBaseChainId(t.chainId) && isEvmContractAddress(t.tokenAddress ?? "")
  );
}

export function tokenToUrlSlug(t: TrendingToken): string {
  const raw = (t.symbol ?? t.name ?? "token").trim();
  return slugifyTokenSegment(raw);
}

export function isEvmContractAddress(s: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(s.trim());
}

/** Path segment for `/base/[segment]`: the lowercase contract, else the symbol slug. */
export function tokenToPathSegment(t: TrendingToken): string {
  const addr = (t.tokenAddress ?? "").trim();
  if (isEvmContractAddress(addr)) return addr.toLowerCase();
  return tokenToUrlSlug(t);
}

/** Match URL segment to token (symbol slug or raw contract). */
export function tokenMatchesPathSegment(
  t: TrendingToken,
  rawPathSlug: string,
  normalizedSymbolSlug: string
): boolean {
  const raw = rawPathSlug.trim();
  if (isEvmContractAddress(raw)) {
    return (t.tokenAddress || "").toLowerCase() === raw.toLowerCase();
  }
  return tokenMatchesPathSlug(t, normalizedSymbolSlug);
}

export function slugifyTokenSegment(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "-")
      .replace(/_/g, "-")
      .replace(/[^a-z0-9-]/g, "")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "token"
  );
}

export function normalizeTokenPathSlug(pathSlug: string): string {
  return pathSlug.trim().toLowerCase().replace(/_/g, "-");
}

function tokenSlugCandidates(t: TrendingToken): Set<string> {
  const out = new Set<string>();
  for (const raw of [t.symbol, t.name, t.uniqueName]) {
    if (typeof raw === "string" && raw.trim()) {
      out.add(slugifyTokenSegment(raw));
    }
  }
  return out;
}

export function tokenMatchesPathSlug(
  t: TrendingToken,
  normalizedPathSlug: string
): boolean {
  if (!normalizedPathSlug) return false;
  for (const s of tokenSlugCandidates(t)) {
    if (s === normalizedPathSlug) return true;
  }
  return false;
}

export function tokenMatchesChain(t: TrendingToken, chain: Chain): boolean {
  return chain === "all" || isBaseChainId(t.chainId);
}

/** Derive screener chain + optional token slug from pathname (client). */
export function parseRexScreenerPath(pathname: string): {
  routeChain: Chain;
  routeTokenSlug: string | null;
} {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) {
    return { routeChain: "all", routeTokenSlug: null };
  }
  const first = parts[0]!.toLowerCase();
  if (first === "rexscreener" && parts.length === 1) {
    return { routeChain: "base", routeTokenSlug: null };
  }
  if (!isScreenerChainSlug(first)) {
    return { routeChain: "all", routeTokenSlug: null };
  }
  const routeChain = slugToChain(first)!;
  if (parts.length >= 2) {
    try {
      return {
        routeChain,
        routeTokenSlug: decodeURIComponent(parts[1]!),
      };
    } catch {
      return { routeChain, routeTokenSlug: parts[1]! };
    }
  }
  return { routeChain, routeTokenSlug: null };
}

/** True when pathname is RexScreener (`/rexscreener`, `/base`, `/base/0x…`). */
export function isRexScreenerPathname(pathname: string): boolean {
  if (!pathname) return false;
  const pathOnly = pathname.split("?")[0] ?? pathname;
  if (pathOnly === "/rexscreener" || pathOnly.startsWith("/rexscreener/"))
    return true;
  if (pathOnly === REX_SCREENER_ALL_HREF) return true;
  const parts = pathOnly.split("/").filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.length > 2) return false;
  return isScreenerChainSlug(parts[0]!.toLowerCase());
}

type MinimalAppRouter = { push: (href: string) => void };

/**
 * Soft-navigate to `/[chain]/[token]` so the address bar (and `usePathname`, via Next’s
 * patched `history.pushState`) updates in the same interaction as the chart UI — not
 * noticeably after `router.push` completes.
 */
export function pushScreenerTokenPathThenNavigate(
  router: MinimalAppRouter,
  nextPath: string
): void {
  if (typeof window !== "undefined") {
    try {
      window.history.pushState(null, "", nextPath);
    } catch {
      /* ignore */
    }
  }
  router.push(nextPath);
}
