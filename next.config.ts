const path = require("path");

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Phantom deeplink crypto imports tweetnacl. pnpm does not always expose that
  // package to webpack on Vercel, so resolve it to the vendored build.
  webpack: (config: { resolve: { alias?: Record<string, string> } }) => {
    config.resolve.alias = {
      ...(config.resolve.alias ?? {}),
      tweetnacl: path.join(__dirname, "src/lib/phantom-deeplink/nacl-fast.js"),
    };
    return config;
  },
  // Files the PnL card image reads at runtime; ship them with the function.
  outputFileTracingIncludes: {
    "/api/og/pnl/**": [
      "./public/fonts/cards/*.ttf",
      "./public/images/avatars/*.webp",
      "./public/images/raptorx.png",
    ],
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**", // Allows any hostname
        pathname: "/.*/**", // Allows any pathname
      },
      {
        protocol: "http",
        hostname: "**", // Allows any hostname
        pathname: "/.*/**", // Allows any pathname
      },
    ],
  },
  async rewrites() {
    return [
      // Next.js does not serve dot-directories from `public/`, so
      // `public/.well-known/assetlinks.json` would 404. Map the well-known path
      // (which Google's Digital Asset Links verifier requires verbatim) onto a
      // route handler that emits it with `content-type: application/json`.
      {
        source: "/.well-known/assetlinks.json",
        destination: "/api/well-known/assetlinks",
      },
    ];
  },
};

module.exports = nextConfig;
