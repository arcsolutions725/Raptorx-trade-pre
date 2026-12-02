import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * `/` renders the landing page (src/app/page.tsx). Everything here goes to the Base
 * screener: its old names, links to chains RaptorX no longer lists, and referral
 * links (`/?referralcode=…`).
 */
export function middleware(request: NextRequest) {
  const url = new URL("/base", request.url);
  // Keep the query (?referralcode=…): sign-up reads it on /base.
  url.search = request.nextUrl.search;
  return NextResponse.redirect(url);
}

export const config = {
  // the old names of the screener, then LEGACY_CHAIN_SLUGS (src/lib/rexscreenerRoutes.ts)
  matcher: [
    { source: "/", has: [{ type: "query", key: "referralcode" }] },
    "/screener",
    "/rexscreener",
    "/(solana|robinhood|bnb|bsc|ethereum|monad)",
    "/(solana|robinhood|bnb|bsc|ethereum|monad)/:path*",
  ],
};
