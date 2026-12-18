// src/app/layout.tsx
import type { Metadata } from "next";
import Script from "next/script";
// TEMP (local test only — REVERT before commit): this machine can't reach Google
// Fonts, so `next/font/google` times out at build. Substitute a system font stack
// so the build works offline. Restore with: git checkout -- src/app/layout.tsx
// import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { PrivyProviderWrapper } from "@/components/providers/PrivyProvider";
import { PostHogProviderWrapper } from "@/components/providers/PostHogProvider";
import { PhantomConnectProvider } from "@/components/providers/PhantomConnectProvider";
import Providers from "@/components/providers/QueryProvider";
import { TradeCard } from "@/components/trade/TradeCard";
import { LiveActivity } from "@/components/trade/LiveActivity";
import { AnyCoinDepositRunner } from "@/hooks/useAnyCoinDeposits";
import { TopbarProvider } from "@/contexts/TopbarContext";
import { DataSourceProvider } from "@/contexts/DataSourceContext";

import { NotificationToaster } from "@/components/ui/notification";
import { OG_IMAGE_PATH, previewImageOrigin } from "@/lib/previewImage";

import { SpeedInsights } from "@vercel/speed-insights/next";
import { Analytics } from "@vercel/analytics/next";

// TEMP (local test only): fake the next/font objects with a className that maps
// the same CSS variables to system fonts (defined below in a <style>).
const geistSans = { variable: "font-geist-sans-fallback" };
const geistMono = { variable: "font-geist-mono-fallback" };

// Base URL for absolute social card image URLs (X/Twitter requires absolute URLs)
const SITE_BASE_URL =
  typeof process !== "undefined" && process.env.NEXT_PUBLIC_SITE_URL
    ? (process.env.NEXT_PUBLIC_SITE_URL as string).replace(/\/$/, "")
    : "https://raptorx.trade";
const OG_IMAGE = `${previewImageOrigin()}${OG_IMAGE_PATH}`;

export const metadata: Metadata = {
  metadataBase: new URL(SITE_BASE_URL),
  applicationName: "RaptorXchange",
  title: {
    default: "RaptorXchange - The Intelligence Engine for Traders",
    template: "%s | RaptorXchange",
  },
  description:
    "We are the AI Bloomberg Terminal for Crypto & Prediction markets. Hunt intelligently, hunt with Raptor.",
  keywords: [
    // Brand & Core
    "RaptorX",
    "RaptorXchange",
    "Raptor",
    "raptorx.trade",

    // Primary Keywords
    "AI crypto trading",
    "AI trading platform",
    "crypto Bloomberg terminal",
    "AI trading analytics",
    "crypto trading intelligence",
    "AI token analysis",
    "crypto market analysis",
    "AI trading reports",
    "crypto trading platform",
    "AI-powered trading",

    // Base Keywords
    "Base trading",
    "Base token analysis",
    "Base DeFi",
    "Base token screener",
    "Base market analytics",
    "Base chain trading platform",
    "Base AI trading",

    // Trading Features
    "crypto token screener",
    "token analytics platform",
    "crypto technical analysis",
    "trading signal generator",
    "crypto market screener",
    "real-time token analysis",
    "crypto price analysis",
    "token price prediction",
    "crypto trading signals",

    // DeFi & Swap
    "DeFi trading",
    "DeFi analytics",
    "crypto swap",
    "token swap",
    "DEX aggregator",
    "DeFi token analysis",

    // Technical Terms
    "crypto trading bot",
    "automated trading",
    "trading algorithm",
    "market intelligence",
    "crypto research platform",
    "token due diligence",
    "crypto fundamentals analysis",

    // Competitive Keywords
    "best crypto trading tool",
    "top crypto analytics platform",
    "crypto trading software",
    "professional crypto trading",
    "institutional crypto trading",

    // Prediction Markets
    "prediction markets",
    "crypto prediction",
    "market prediction",

    // General
    "AI",
    "Trading",
    "crypto",
    "trade",
    "cryptocurrency",
    "blockchain",
    "trading analytics",
    "token analytics",
  ],
  authors: [{ name: "RaptorX" }],
  creator: "RaptorX",
  publisher: "RaptorX",
  category: "Finance",
  classification: "Cryptocurrency Trading Platform",
  // the designer's icon set (frontend/design/assets): .ico for old browsers, PNGs for the rest
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/favicon-32.png", type: "image/png", sizes: "32x32" },
      { url: "/favicon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: { url: "/apple-touch-icon.png", sizes: "180x180" },
  },
  // PWA manifest served statically from /public/manifest.json (required at this
  // exact path by the PWA tooling; single source of truth for install metadata).
  manifest: "/manifest.json",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    url: "/",
    title: "RaptorX - The Intelligent Pro Terminal for Prediction Markets & Crypto",
    siteName: "RaptorXchange",
    description:
      "We are the AI Bloomberg Terminal for Crypto & Prediction markets. Hunt intelligently, hunt with Raptor.",
    locale: "en_US",
    images: [
      {
        url: OG_IMAGE,
        width: 1200,
        height: 630,
        alt: "RaptorX: The AI Engine For Internet Markets",
        type: "image/jpeg",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "RaptorX - The Intelligent Pro Terminal for Prediction Markets & Crypto",
    description:
      "We are the AI Bloomberg Terminal for Crypto & Prediction markets. Hunt intelligently, hunt with Raptor.",
    images: [OG_IMAGE],
    creator: "@huntonraptor",
    site: "@huntonraptor",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-video-preview": -1,
      "max-snippet": -1,
    },
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_VERIFICATION,
    yandex: process.env.NEXT_PUBLIC_YANDEX_VERIFICATION,
  },
  other: {
    "base:app_id": "69b71548d6271e8cedf2adbd",
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "black-translucent",
    "format-detection": "telephone=no",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        {/* TEMP (local test only): map the Geist CSS variables to system fonts. */}
        <style
          dangerouslySetInnerHTML={{
            __html: `
              .font-geist-sans-fallback { --font-geist-sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
              .font-geist-mono-fallback { --font-geist-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
            `,
          }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {/* Phantom Portal Meta Tags */}
        <Script
          id="phantom-portal-config"
          strategy="afterInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              if (typeof document !== 'undefined') {
                const metaAppId = document.createElement('meta');
                metaAppId.name = 'phantom-app-id';
                metaAppId.content = '${process.env.NEXT_PUBLIC_PHANTOM_APP_ID || ""}';
                document.head.appendChild(metaAppId);
                
                const metaAppName = document.createElement('meta');
                metaAppName.name = 'phantom-app-name';
                metaAppName.content = 'RaptorXchange';
                document.head.appendChild(metaAppName);
                
                const metaAppDesc = document.createElement('meta');
                metaAppDesc.name = 'phantom-app-description';
                metaAppDesc.content = 'AI-powered Bloomberg Terminal for cryptocurrency trading. Real-time token analysis, AI trading reports, and technical indicators for Base.';
                document.head.appendChild(metaAppDesc);
              }
            `,
          }}
        />
        <Script
          id="ld-json-website"
          type="application/ld+json"
          strategy="afterInteractive"
        >
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebSite",
            name: "RaptorXchange",
            alternateName: "RaptorX",
            url:
              (typeof window === "undefined"
                ? (typeof process !== "undefined" &&
                    process.env.NEXT_PUBLIC_SITE_URL) ||
                  "https://raptorx.trade"
                : window.location.origin) + "/",
            description:
              "AI-powered Bloomberg Terminal for cryptocurrency trading. Real-time token analysis, AI trading reports, and technical indicators for Base.",
            inLanguage: "en-US",
            potentialAction: {
              "@type": "SearchAction",
              target: {
                "@type": "EntryPoint",
                urlTemplate: "{+base}/?q={search_term_string}",
              },
              "query-input": "required name=search_term_string",
            },
          })}
        </Script>
        <Script
          id="ld-json-organization"
          type="application/ld+json"
          strategy="afterInteractive"
        >
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "Organization",
            name: "RaptorX",
            legalName: "RaptorX",
            url:
              (typeof window === "undefined"
                ? (typeof process !== "undefined" &&
                    process.env.NEXT_PUBLIC_SITE_URL) ||
                  "https://raptorx.trade"
                : window.location.origin) + "/",
            logo: "/images/logo.png",
            description:
              "RaptorX provides AI-powered cryptocurrency trading intelligence and analytics for Base.",
            sameAs: [
              "https://x.com/huntonraptor",
              "https://twitter.com/huntonraptor",
            ],
            contactPoint: {
              "@type": "ContactPoint",
              contactType: "Customer Support",
              email: "support@raptorx.trade",
            },
          })}
        </Script>
        <Script
          id="ld-json-software"
          type="application/ld+json"
          strategy="afterInteractive"
        >
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "SoftwareApplication",
            name: "RaptorXchange",
            applicationCategory: "FinanceApplication",
            operatingSystem: "Web Browser",
            offers: {
              "@type": "Offer",
              price: "0",
              priceCurrency: "USD",
            },
            aggregateRating: {
              "@type": "AggregateRating",
              ratingValue: "4.8",
              ratingCount: "100",
            },
            description:
              "AI-powered cryptocurrency trading intelligence platform with real-time token analysis, AI trading reports, technical indicators, and market insights for Base.",
            featureList: [
              "AI-powered token analysis",
              "Real-time market data",
              "Technical indicators",
              "Trading reports generation",
              "Base token screening",
              "Base token analysis",
              "Base swaps",
              "Market intelligence",
            ],
            screenshot: `${SITE_BASE_URL}/images/x_banner.png`,
            url:
              (typeof window === "undefined"
                ? (typeof process !== "undefined" &&
                    process.env.NEXT_PUBLIC_SITE_URL) ||
                  "https://raptorx.trade"
                : window.location.origin) + "/",
          })}
        </Script>
        <Script
          id="ld-json-service"
          type="application/ld+json"
          strategy="afterInteractive"
        >
          {JSON.stringify({
            "@context": "https://schema.org",
            "@type": "FinancialProduct",
            name: "RaptorXchange Trading Platform",
            description:
              "AI-powered cryptocurrency trading intelligence and analytics platform for Base tokens.",
            provider: {
              "@type": "Organization",
              name: "RaptorX",
            },
            category: "Cryptocurrency Trading",
            areaServed: "Worldwide",
            serviceType: [
              "Token Analysis",
              "Trading Reports",
              "Market Analytics",
              "Technical Analysis",
              "Token Screening",
            ],
          })}
        </Script>
        <PrivyProviderWrapper>
          <PostHogProviderWrapper>
            <PhantomConnectProvider
              appId={process.env.NEXT_PUBLIC_PHANTOM_APP_ID}
            >
              <TopbarProvider>
                <DataSourceProvider>
                  <Providers>
                    {children}
                    {/* designer PR #7: trade confirmation card + live activity pop-ups */}
                    <TradeCard />
                    <LiveActivity />
                    {/* any-coin deposits: turns coins sent to the RaptorX address on other networks into ETH on Base */}
                    <AnyCoinDepositRunner />
                    <SpeedInsights />
                    <Analytics />
                  </Providers>
                  <NotificationToaster />
                  {/* <Footer /> */}
                </DataSourceProvider>
              </TopbarProvider>
            </PhantomConnectProvider>
          </PostHogProviderWrapper>
        </PrivyProviderWrapper>
      </body>
    </html>
  );
}
