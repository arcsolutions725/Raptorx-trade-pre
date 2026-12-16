/**
 * GET (public) -> image/png 1200x630: the PnL card image that X shows for a
 * shared card link. Draws only the card's public snapshot, in the design of the
 * share dialog (three themes, the sharer's avatar and tier).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "@vercel/og";
import { ApiError, handle } from "@/lib/http/apiError";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import type { CardTheme, PnlCard } from "@/lib/contracts/trading";
import { avatarFor, tierByKey } from "@/lib/points/tiers";
import { getCard } from "@/lib/trading/cards";
import { siteUrl } from "@/lib/trading/config";
import { safeLogoUrl } from "@/lib/trading/market";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const W = 1200;
const H = 630;
const UP = "#45E3A3";
const DOWN = "#FF7A7A";
const TEXT = "#F5F3F0";
const MUTED = "#B3B2B1";
const DIM = "#8A8988";

const THEMES: Record<CardTheme, { bg: string; glow: [string, number]; accent: string; line: string }> = {
  gold: { bg: "linear-gradient(135deg, #1C1408 0%, #0B0907 55%, #050505 100%)", glow: ["#FFB800", 0.3], accent: "#FFC23D", line: "rgba(255,209,92,0.10)" },
  claw: { bg: "linear-gradient(135deg, #2A0A0C 0%, #120707 55%, #050505 100%)", glow: ["#E3311F", 0.38], accent: "#FF5A3C", line: "rgba(255,106,19,0.11)" },
  night: { bg: "linear-gradient(135deg, #0B1222 0%, #070A12 55%, #040507 100%)", glow: ["#5B8CFF", 0.28], accent: "#8FB0FF", line: "rgba(143,176,255,0.10)" },
};

/** A file under public/, resized, as a PNG data URL (read once). */
const fileCache = new Map<string, Promise<string | null>>();
function publicImage(file: string, width: number, height: number): Promise<string | null> {
  let hit = fileCache.get(file);
  if (!hit) {
    hit = (async () => {
      try {
        const sharp = (await import("sharp")).default;
        const buf = await readFile(path.join(process.cwd(), "public", "images", file));
        const png = await sharp(buf).resize(width, height, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        return `data:image/png;base64,${png.toString("base64")}`;
      } catch {
        return null;
      }
    })();
    fileCache.set(file, hit);
  }
  return hit;
}

/** The design's fonts (both under the SIL Open Font License), or the built-in one if a file is missing. */
let fontCache: Promise<{ name: string; data: ArrayBuffer; weight: 500 | 800; style: "normal" }[] | undefined> | null = null;
function cardFonts() {
  fontCache ??= (async () => {
    try {
      const load = async (file: string) => {
        const buf = await readFile(path.join(process.cwd(), "public", "fonts", "cards", file));
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      };
      return [
        { name: "Card", data: await load("InstrumentSans-Medium.ttf"), weight: 500 as const, style: "normal" as const },
        { name: "Card", data: await load("Archivo-ExtraBold.ttf"), weight: 800 as const, style: "normal" as const },
      ];
    } catch {
      return undefined;
    }
  })();
  return fontCache;
}

const MAX_LOGO_BYTES = 2_000_000;

/**
 * Token logo as a PNG data URL: only from the known image hosts, no
 * redirects (so an open redirect can't reach other hosts), 3 s, 2 MB and
 * 4096x4096 pixels at most (no decompression bombs).
 */
async function logoImage(url: string | null): Promise<string | null> {
  const safe = safeLogoUrl(url);
  if (!safe) return null;
  try {
    const res = await fetch(safe, { signal: AbortSignal.timeout(3_000), headers: { accept: "image/*" }, redirect: "error" });
    if (!res.ok || !res.body) return null;
    if (Number(res.headers.get("content-length") ?? "0") > MAX_LOGO_BYTES) return null;
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_LOGO_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const buf = Buffer.concat(chunks);
    const sharp = (await import("sharp")).default;
    const png = await sharp(buf, { limitInputPixels: 4096 * 4096 }).resize(120, 120, { fit: "cover" }).png().toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null;
  }
}

const fmtUsd = (n: number) =>
  `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtPrice = (n: number | null) =>
  n == null ? "-" : n === 0 ? "$0" : n >= 1 ? fmtUsd(n) : `$${n.toPrecision(4).replace(/0+$/, "")}`;
const fmtPct = (n: number) =>
  `${n >= 0 ? "+" : ""}${Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;

/** Text a user can influence (names, symbols): printable characters only, bounded. */
const clean = (s: string, max: number) => s.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, "").slice(0, max);

function sparkImage(values: readonly number[], color: string): string | null {
  const v = values.filter((x) => Number.isFinite(x) && x >= 0 && x <= 1).slice(0, 200);
  if (v.length < 2) return null;
  const w = 1080;
  const h = 120;
  const pts = v.map((y, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(8 + (1 - y) * (h - 16)).toFixed(1)}`);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">` +
    `<defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0.28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>` +
    `<path d="M${pts.join("L")}L${w},${h}L0,${h}Z" fill="url(#f)"/>` +
    `<path d="M${pts.join("L")}" fill="none" stroke="${color}" stroke-width="4" stroke-linejoin="round"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** The soft light behind the sharer, as a full-size image (a CSS radial gradient gets clipped). */
function glowImage([color, opacity]: [string, number]): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="980" cy="120" r="600"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#g)"/></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

/** +$12.00, -$3.10, or $0.00. */
const signedUsd = (n: number) => (n > 0 ? "+" : "") + fmtUsd(n === 0 ? 0 : n);

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, width: 190 }}>
      <div style={{ fontSize: 18, color: DIM, letterSpacing: 1 }}>{label}</div>
      <div style={{ fontSize: 28, color: TEXT, fontWeight: 600 }}>{value}</div>
    </div>
  );
}

function Card({ card, brand, logo, avatar }: { card: PnlCard; brand: string | null; logo: string | null; avatar: string | null }) {
  const th = THEMES[card.theme];
  const color = card.result === "profit" ? UP : DOWN;
  const tier = tierByKey(card.tier);
  const spark = sparkImage(card.spark, color);
  const symbol = card.token ? clean(card.token.symbol, 14) : "";
  const title = card.token ? `$${symbol}` : "Total portfolio";
  const sub = card.token
    ? `${clean(card.token.name, 28)} · ${card.positionStatus === "closed" ? "Closed" : "Open"}`
    : clean(card.walletLabel, 28);
  const host = siteUrl().replace(/^https?:\/\//, "");
  const facts: [string, string][] = card.token
    ? [
        ["ENTRY", fmtPrice(card.entryPriceUsd)],
        [card.positionStatus === "closed" ? "EXIT" : "NOW", fmtPrice(card.exitPriceUsd)],
      ]
    : [
        ["VALUE", card.valueUsd == null ? "—" : fmtUsd(card.valueUsd)],
        ["TOKENS", String(card.tokenCount ?? 0)],
      ];
  return (
    <div style={{ width: W, height: H, display: "flex", position: "relative", background: th.bg, fontFamily: "Card, sans-serif" }}>
      <img src={glowImage(th.glow)} width={W} height={H} style={{ position: "absolute", top: 0, left: 0 }} alt="" />
      {[1, 2, 3, 4, 5].map((i) => (
        <div key={i} style={{ position: "absolute", top: i * 105, left: 0, width: W, height: 1, background: th.line, display: "flex" }} />
      ))}

      {/* Header */}
      <div style={{ position: "absolute", top: 40, left: 60, display: "flex", alignItems: "center", gap: 22 }}>
        {brand ? <img src={brand} width={88} height={75} alt="" /> : <div style={{ fontSize: 34, fontWeight: 800, color: th.accent }}>RaptorX</div>}
        <div style={{ fontSize: 20, color: th.accent, letterSpacing: 2 }}>{card.period === "ALL" ? "ALL-TIME PNL" : `${card.period} PNL`}</div>
      </div>

      {/* Subject */}
      <div style={{ position: "absolute", top: 148, left: 60, display: "flex", alignItems: "center", gap: 18 }}>
        {card.token ? (
          logo ? (
            <img src={logo} width={60} height={60} style={{ borderRadius: 30 }} alt="" />
          ) : (
            <div style={{ width: 60, height: 60, borderRadius: 30, background: th.accent, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 800, color: "#0B0907" }}>
              {symbol.slice(0, 1)}
            </div>
          )
        ) : null}
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 44, fontWeight: 800, color: TEXT, lineHeight: 1.1 }}>{title}</div>
          <div style={{ fontSize: 22, color: MUTED }}>{sub}</div>
        </div>
      </div>

      {/* Number */}
      <div style={{ position: "absolute", top: 248, left: 56, display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: card.pnlPct >= 10_000 || card.pnlPct <= -10_000 ? 96 : 128, fontWeight: 900, color, lineHeight: 1 }}>{fmtPct(card.pnlPct)}</div>
        {card.pnlUsd != null ? (
          <div style={{ fontSize: 38, fontWeight: 700, color, marginTop: 10, marginLeft: 4 }}>{signedUsd(card.pnlUsd)}</div>
        ) : null}
      </div>

      {/* Sharer */}
      <div style={{ position: "absolute", top: 44, left: 880, width: 260, display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ width: 206, height: 206, borderRadius: 103, display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(180deg, ${tier.from} 0%, ${tier.to} 100%)` }}>
          <div style={{ width: 192, height: 192, borderRadius: 96, background: "#120C08", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", fontSize: 84, fontWeight: 800, color: TEXT }}>
            {avatar ? <img src={avatar} width={186} height={186} style={{ borderRadius: 93 }} alt="" /> : clean(card.username, 24).slice(0, 1).toUpperCase()}
          </div>
        </div>
        <div style={{ fontSize: 28, fontWeight: 700, color: TEXT, marginTop: 14 }}>{clean(card.username, 18)}</div>
        <div style={{ fontSize: 18, color: th.accent, letterSpacing: 1, marginTop: 2 }}>{`${tier.name.toUpperCase()} TIER`}</div>
      </div>

      {/* Facts */}
      <div style={{ position: "absolute", top: 378, left: 800, display: "flex" }}>
        {facts.map(([label, value]) => (
          <Fact key={label} label={label} value={value} />
        ))}
      </div>

      {spark ? <img src={spark} width={1080} height={120} style={{ position: "absolute", top: 456, left: 60 }} alt="" /> : null}

      {/* Footer */}
      <div style={{ position: "absolute", top: 582, left: 0, width: W, height: 48, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 60px", background: "rgba(0,0,0,0.45)", fontSize: 18, color: MUTED }}>
        <div style={{ display: "flex" }}>
          {card.referralCode ? `Trade with me on RaptorX · ${host}?referralcode=${clean(card.referralCode, 24)}` : host}
        </div>
        <div style={{ display: "flex" }}>
          {new Date(card.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}
        </div>
      </div>
    </div>
  );
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    rateLimit(`pnl-card-image:${clientIp(request)}`, 60, 60_000);
    const card = await getCard((await params).id);
    if (!card) throw new ApiError(404, "NOT_FOUND", "This card doesn't exist or was deleted.");
    const [brand, logo, avatar] = await Promise.all([
      publicImage("raptorx-logo.svg", 176, 150),
      logoImage(card.token?.logoUrl ?? null),
      publicImage(`avatars/${avatarFor(card.username)}.webp`, 186, 186),
    ]);
    const image = new ImageResponse(<Card card={card} brand={brand} logo={logo} avatar={avatar} />, {
      width: W,
      height: H,
      fonts: await cardFonts(),
    });
    // Short cache: a deleted card's image stops being served within minutes.
    image.headers.set("Cache-Control", "public, max-age=300, s-maxage=300");
    return image;
  });
}
