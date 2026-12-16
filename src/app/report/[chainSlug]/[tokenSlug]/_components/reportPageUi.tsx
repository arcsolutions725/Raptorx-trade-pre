"use client";

/* Small pieces of the Full Report page (design/report.html): icons from the prototype sprite,
   the token avatar, the head's project links and helpers. Styles: styles/pages/report-page.css. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { TokenChain } from "@/lib/tokenChain";
import type { ProjectSocialLinks } from "@/lib/api/projectSocials";
import {
  chainBadgeFor,
  monogramBackground,
  monogramOf,
} from "@/app/(rexscreener)/_components/trendingtable/tablecontent/tokenMeta";

type IcoProps = { size?: number };

function Svg({ size = 14, children }: IcoProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export const IcoChevR = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <path d="M9 6l6 6-6 6" {...stroke} strokeWidth={2.2} />
  </Svg>
);
export const IcoExt = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <path d="M7 17L17 7M9 7h8v8" {...stroke} strokeWidth={2.4} />
  </Svg>
);
export const IcoX = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <path
      fill="currentColor"
      d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
    />
  </Svg>
);
export const IcoGlobe = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" {...stroke} strokeWidth={2} />
    <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" {...stroke} strokeWidth={2} />
  </Svg>
);
export const IcoScan = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6" {...stroke} strokeWidth={2} />
  </Svg>
);
export const IcoTg = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <path d="M21 4L3 11l6 2 2 6 3-4 5 4z" {...stroke} strokeWidth={2} />
  </Svg>
);
export const IcoChat = ({ size = 12 }: IcoProps) => (
  <Svg size={size}>
    <path d="M4 5h16v11H9l-5 4z" {...stroke} strokeWidth={2} />
  </Svg>
);
export const IcoRefresh = ({ size = 14 }: IcoProps) => (
  <Svg size={size}>
    <path d="M20 11a8 8 0 10-2 6M20 4v7h-7" {...stroke} strokeWidth={2} />
  </Svg>
);
export const IcoShare = ({ size = 14 }: IcoProps) => (
  <Svg size={size}>
    <path d="M4 12v7h16v-7M12 3v12M7 8l5-5 5 5" {...stroke} strokeWidth={2} />
  </Svg>
);
export const IcoCheck = ({ size = 14 }: IcoProps) => (
  <Svg size={size}>
    <path d="M5 12l5 5 9-10" {...stroke} strokeWidth={2.6} />
  </Svg>
);
export const IcoLock = ({ size = 22 }: IcoProps) => (
  <Svg size={size}>
    <rect x="5" y="10" width="14" height="10" rx="2.5" {...stroke} strokeWidth={2} />
    <path d="M8 10V7a4 4 0 018 0v3" {...stroke} strokeWidth={2} />
  </Svg>
);

/** Token logo with the chain badge (design .rx-avatar--token + .rx-avatar__chain); initials when the logo fails. */
export function ReportTokenAvatar({
  src,
  symbol,
  chain,
  size = 48,
}: {
  src: string | null;
  symbol: string;
  chain: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    setFailed(false);
    // an image that failed before the page was hydrated never calls onError
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth === 0) setFailed(true);
  }, [src]);
  const show = !!src && !failed;
  const badge = chainBadgeFor(chain);
  return (
    <span
      className="rx-avatar rx-avatar--token rp-ava"
      style={{
        width: size,
        height: size,
        background: show ? "var(--rx-surface-3)" : monogramBackground(symbol || "?"),
      }}
    >
      {show ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={imgRef} className="rx-avatar__img" src={src!} alt="" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <span aria-hidden="true">{monogramOf(symbol || "?")}</span>
      )}
      <span className="rx-avatar__chain rp-ava__chain" title={badge.label}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={badge.src} alt="" />
      </span>
    </span>
  );
}

/** Block explorer for a token (same mapping as the token page's explorer button). */
export function explorerFor(chain: TokenChain, address: string): { name: string; href: string } {
  const a = encodeURIComponent(address);
  switch (chain) {
    case "base":
      return { name: "BaseScan", href: `https://basescan.org/token/${a}` };
    case "ethereum":
      return { name: "Etherscan", href: `https://etherscan.io/token/${a}` };
    case "bsc":
      return { name: "BSCScan", href: `https://bscscan.com/token/${a}` };
    case "monad":
      return { name: "MonadScan", href: `https://monadscan.com/address/${a}` };
    case "robinhood":
      return { name: "RobinhoodScan", href: `https://robinhoodchain.blockscout.com/token/${a}` };
    default:
      return { name: "SolScan", href: `https://solscan.io/token/${a}` };
  }
}

/** Head links (design .rep-head__links): the project's own X / Website / Telegram, then the explorer. */
export function ReportHeadLinks({
  links,
  explorer,
}: {
  links: ProjectSocialLinks;
  explorer: { name: string; href: string };
}) {
  const items: { key: string; label: string; href: string; icon: ReactNode }[] = [];
  if (links.twitter) items.push({ key: "x", label: "X", href: links.twitter, icon: <IcoX /> });
  if (links.website) items.push({ key: "web", label: "Website", href: links.website, icon: <IcoGlobe /> });
  if (links.telegram) items.push({ key: "tg", label: "Telegram", href: links.telegram, icon: <IcoTg /> });
  if (links.discord) items.push({ key: "dc", label: "Discord", href: links.discord, icon: <IcoChat /> });
  items.push({ key: "scan", label: explorer.name, href: explorer.href, icon: <IcoScan /> });
  return (
    <div className="rep-head__links">
      {items.map((it) => (
        <a key={it.key} href={it.href} target="_blank" rel="noopener noreferrer" aria-label={it.label}>
          {it.icon}
          {it.key === "x" ? null : it.label}
        </a>
      ))}
    </div>
  );
}

/** "Updated 9/7/2026 at 04:17 PM" (design report.html). */
export function updatedLine(raw?: string | Date | null): string | null {
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return `Updated ${d.toLocaleDateString("en-US")} at ${d.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

/** Seconds left on the ~100 s estimate the token bar counts down while a report is written. */
export function useGenCountdown(startedAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [startedAt]);
  if (!startedAt) return null;
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  return Math.max(1, 100 - (elapsed % 100));
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
