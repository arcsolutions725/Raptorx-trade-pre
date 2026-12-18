/**
 * GET (public) -> image/png: a shared PnL card.
 *   default      1080x1350 portrait card (download, copy, the public card page)
 *   ?format=og   1200x630 link preview for X: the portrait card beside a headline
 * Draws only the card's public snapshot, in the design of the share dialog's preview
 * (three themes, a mascot for the result, the sharer's avatar and tier).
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
import { CARD_H, CARD_W, cardMascot, fitPctSize } from "@/lib/trading/cardDesign";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OG_W = 1200;
const OG_H = 630;
const UP = "#45E3A3";
const DOWN = "#FF7A7A";
const TEXT = "#F5F3F0";
const MUTED = "#B3B2B1";
const DIM = "#8A8988";

const THEMES: Record<CardTheme, { bg: string; glow: [string, number]; accent: string; line: string; chip: string }> = {
  gold: { bg: "linear-gradient(160deg, #241808 0%, #0E0A06 45%, #050505 100%)", glow: ["#FFB800", 0.34], accent: "#FFC23D", line: "rgba(255,209,92,0.16)", chip: "rgba(255,194,61,0.10)" },
  claw: { bg: "linear-gradient(160deg, #320C0E 0%, #140707 45%, #050505 100%)", glow: ["#E3311F", 0.42], accent: "#FF5A3C", line: "rgba(255,106,19,0.18)", chip: "rgba(255,90,60,0.10)" },
  night: { bg: "linear-gradient(160deg, #0E1730 0%, #070A14 45%, #040507 100%)", glow: ["#5B8CFF", 0.32], accent: "#8FB0FF", line: "rgba(143,176,255,0.16)", chip: "rgba(143,176,255,0.10)" },
};

/** A file under public/, resized, as a PNG data URL (read once). */
const fileCache = new Map<string, Promise<string | null>>();
function publicImage(file: string, width: number, height: number): Promise<string | null> {
  const key = `${file}@${width}x${height}`;
  let hit = fileCache.get(key);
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
    fileCache.set(key, hit);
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
  n == null ? "—" : n === 0 ? "$0" : n >= 1 ? fmtUsd(n) : `$${n.toPrecision(4).replace(/0+$/, "")}`;
const fmtPct = (n: number) =>
  `${n >= 0 ? "+" : ""}${Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
/** +$12.00, -$3.10, or $0.00. */
const signedUsd = (n: number) => (n > 0 ? "+" : "") + fmtUsd(n === 0 ? 0 : n);

/** Text a user can influence (names, symbols): printable characters only, bounded. */
const clean = (s: string, max: number) => s.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, "").slice(0, max);

/** Soft light, as a full-size image (a CSS radial gradient gets clipped). */
function glowImage(w: number, h: number, spots: [number, number, number, string, number][]): string {
  const defs = spots
    .map(
      ([cx, cy, r, color, opacity], i) =>
        `<radialGradient id="g${i}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`,
    )
    .join("");
  const rects = spots.map((_, i) => `<rect width="${w}" height="${h}" fill="url(#g${i})"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs}</defs>${rects}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", width: 520, paddingBottom: 14, borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
      <div style={{ fontSize: 30, color: MUTED }}>{label}</div>
      <div style={{ fontSize: 36, color: TEXT, fontWeight: 800 }}>{value}</div>
    </div>
  );
}

type Art = { brand: string | null; logo: string | null; avatar: string | null; mascot: string | null };

/** The 1080x1350 card. Same layout as the dialog's canvas preview (PnlShareDialog). */
function PortraitCard({ card, art }: { card: PnlCard; art: Art }) {
  const th = THEMES[card.theme];
  const up = card.result === "profit";
  const color = up ? UP : DOWN;
  const tier = tierByKey(card.tier);
  const symbol = card.token ? clean(card.token.symbol, 14) : "";
  const title = card.token ? `$${symbol}` : "Total Portfolio";
  const chip = card.token ? (card.positionStatus === "closed" ? "Closed" : "Open") : clean(card.walletLabel, 22);
  const pctText = fmtPct(card.pnlPct);
  const rows: [string, string][] = card.token
    ? [
        ["Entry Price", fmtPrice(card.entryPriceUsd)],
        [card.positionStatus === "closed" ? "Exit Price" : "Price Now", fmtPrice(card.exitPriceUsd)],
      ]
    : [
        ["Value", card.valueUsd == null ? "—" : fmtUsd(card.valueUsd)],
        ["Tokens", String(card.tokenCount ?? 0)],
      ];
  const made = new Date(card.createdAt);
  const stamp = `${made.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" })} ${made.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" })} UTC`;
  return (
    <div style={{ width: CARD_W, height: CARD_H, display: "flex", position: "relative", background: th.bg, fontFamily: "Card, sans-serif" }}>
      <img
        src={glowImage(CARD_W, CARD_H, [
          [880, 180, 760, th.glow[0], th.glow[1]],
          [760, 900, 520, color, 0.16],
          [80, 1350, 620, th.glow[0], 0.12],
        ])}
        width={CARD_W}
        height={CARD_H}
        style={{ position: "absolute", top: 0, left: 0 }}
        alt=""
      />
      <div style={{ position: "absolute", top: 28, left: 28, width: CARD_W - 56, height: CARD_H - 56, borderRadius: 40, border: `2px solid ${th.line}`, display: "flex" }} />

      {/* Header */}
      <div style={{ position: "absolute", top: 76, left: 76, width: CARD_W - 152, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          {art.brand ? <img src={art.brand} width={94} height={80} alt="" /> : null}
          <div style={{ fontSize: 40, fontWeight: 800, color: TEXT, letterSpacing: -0.5 }}>RaptorX</div>
        </div>
        <div style={{ display: "flex", padding: "10px 22px", borderRadius: 999, border: `2px solid ${th.accent}`, background: th.chip, color: th.accent, fontSize: 24, letterSpacing: 3 }}>
          {card.period === "ALL" ? "ALL-TIME PNL" : `${card.period} PNL`}
        </div>
      </div>

      {/* Subject */}
      <div style={{ position: "absolute", top: 250, left: 76, display: "flex", alignItems: "center", gap: 20 }}>
        {card.token ? (
          art.logo ? (
            <img src={art.logo} width={76} height={76} style={{ borderRadius: 38 }} alt="" />
          ) : (
            <div style={{ width: 76, height: 76, borderRadius: 38, background: th.accent, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 36, fontWeight: 800, color: "#0B0907" }}>
              {symbol.slice(0, 1)}
            </div>
          )
        ) : null}
        <div style={{ fontSize: 60, fontWeight: 800, color: TEXT, letterSpacing: -1 }}>{title}</div>
        <div style={{ display: "flex", padding: "6px 18px", borderRadius: 12, border: `2px solid ${color}`, color, fontSize: 26 }}>{chip}</div>
      </div>

      {/* The number */}
      <div style={{ position: "absolute", top: 370, left: 66, display: "flex", flexDirection: "column" }}>
        <div style={{ fontSize: fitPctSize(pctText), fontWeight: 800, color, lineHeight: 1, letterSpacing: -4, textShadow: `0 0 48px ${up ? "rgba(69,227,163,0.45)" : "rgba(255,122,122,0.45)"}` }}>
          {pctText}
        </div>
        {card.pnlUsd != null ? (
          <div style={{ fontSize: 56, fontWeight: 800, color, marginTop: 16, marginLeft: 8, opacity: 0.92 }}>{signedUsd(card.pnlUsd)}</div>
        ) : null}
      </div>

      {/* Facts */}
      <div style={{ position: "absolute", top: 720, left: 76, display: "flex", flexDirection: "column", gap: 22 }}>
        {rows.map(([label, value]) => (
          <Row key={label} label={label} value={value} />
        ))}
      </div>

      {/* Mascot */}
      {art.mascot ? <img src={art.mascot} width={500} height={500} style={{ position: "absolute", top: 640, left: 560 }} alt="" /> : null}

      {/* Footer: who shared it, referral, when */}
      <div style={{ position: "absolute", top: 1150, left: 76, width: CARD_W - 152, height: 2, background: th.line, display: "flex" }} />
      <div style={{ position: "absolute", top: 1180, left: 76, width: CARD_W - 152, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div style={{ width: 92, height: 92, borderRadius: 46, display: "flex", alignItems: "center", justifyContent: "center", background: `linear-gradient(180deg, ${tier.from} 0%, ${tier.to} 100%)` }}>
            <div style={{ width: 84, height: 84, borderRadius: 42, background: "#120C08", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", fontSize: 40, fontWeight: 800, color: TEXT }}>
              {art.avatar ? <img src={art.avatar} width={80} height={80} style={{ borderRadius: 40 }} alt="" /> : clean(card.username, 24).slice(0, 1).toUpperCase()}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 34, fontWeight: 800, color: TEXT }}>{clean(card.username, 18)}</div>
            <div style={{ fontSize: 22, color: th.accent, letterSpacing: 2 }}>{`${tier.name.toUpperCase()} TIER`}</div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6 }}>
          {card.referralCode ? (
            <div style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
              <div style={{ fontSize: 26, color: MUTED }}>Referral code</div>
              <div style={{ fontSize: 34, fontWeight: 800, color: th.accent }}>{clean(card.referralCode, 24)}</div>
            </div>
          ) : (
            <div style={{ fontSize: 30, fontWeight: 800, color: th.accent }}>{siteUrl().replace(/^https?:\/\//, "")}</div>
          )}
          <div style={{ fontSize: 22, color: DIM }}>{stamp}</div>
        </div>
      </div>
    </div>
  );
}

/** The X link preview: the portrait card (as an image) beside the headline. */
function OgCard({ card, art, portrait }: { card: PnlCard; art: Art; portrait: string }) {
  const th = THEMES[card.theme];
  const up = card.result === "profit";
  const color = up ? UP : DOWN;
  const what = card.token ? `$${clean(card.token.symbol, 14)}` : "their portfolio";
  const when = card.period === "ALL" ? "all time" : `the last ${card.period}`;
  const pctText = fmtPct(card.pnlPct);
  return (
    <div style={{ width: OG_W, height: OG_H, display: "flex", position: "relative", background: th.bg, fontFamily: "Card, sans-serif" }}>
      <img
        src={glowImage(OG_W, OG_H, [
          [900, 300, 620, th.glow[0], th.glow[1]],
          [260, 330, 520, color, 0.12],
        ])}
        width={OG_W}
        height={OG_H}
        style={{ position: "absolute", top: 0, left: 0 }}
        alt=""
      />
      <div style={{ position: "absolute", top: 70, left: 70, width: 600, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          {art.brand ? <img src={art.brand} width={66} height={56} alt="" /> : null}
          <div style={{ fontSize: 32, fontWeight: 800, color: TEXT }}>RaptorX</div>
        </div>
        <div style={{ fontSize: 36, color: MUTED, marginTop: 56 }}>{`@${clean(card.username, 18)} is ${up ? "up" : "down"}`}</div>
        <div style={{ fontSize: Math.min(120, fitPctSize(pctText) * 0.62), fontWeight: 800, color, lineHeight: 1.05, letterSpacing: -3, marginTop: 6, textShadow: `0 0 36px ${up ? "rgba(69,227,163,0.4)" : "rgba(255,122,122,0.4)"}` }}>
          {pctText}
        </div>
        <div style={{ fontSize: 36, color: TEXT, marginTop: 10 }}>{`on ${what} · ${when}`}</div>
        <div style={{ display: "flex", marginTop: 54, padding: "14px 26px", borderRadius: 14, background: th.accent, color: "#0B0907", fontSize: 26, fontWeight: 800, alignSelf: "flex-start" }}>
          Trade on RaptorX
        </div>
      </div>
      <img src={portrait} width={432} height={540} style={{ position: "absolute", top: 45, left: 712, borderRadius: 22, boxShadow: "0 24px 60px rgba(0,0,0,0.6)" }} alt="" />
    </div>
  );
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    rateLimit(`pnl-card-image:${clientIp(request)}`, 60, 60_000);
    const card = await getCard((await params).id);
    if (!card) throw new ApiError(404, "NOT_FOUND", "This card doesn't exist or was deleted.");
    const og = new URL(request.url).searchParams.get("format") === "og";
    const [brand, logo, avatar, mascot, fonts] = await Promise.all([
      publicImage("raptorx-logo.svg", 188, 160),
      logoImage(card.token?.logoUrl ?? null),
      publicImage(`avatars/${avatarFor(card.username)}.webp`, 160, 160),
      publicImage(cardMascot(card.result === "profit", card.pnlPct), 500, 500),
      cardFonts(),
    ]);
    const art = { brand, logo, avatar, mascot };
    const portrait = new ImageResponse(<PortraitCard card={card} art={art} />, { width: CARD_W, height: CARD_H, fonts });
    let image: Response = portrait;
    if (og) {
      const sharp = (await import("sharp")).default;
      const small = await sharp(Buffer.from(await portrait.arrayBuffer())).resize(432, 540).png().toBuffer();
      image = new ImageResponse(<OgCard card={card} art={art} portrait={`data:image/png;base64,${small.toString("base64")}`} />, {
        width: OG_W,
        height: OG_H,
        fonts,
      });
    }
    // Short cache: a deleted card's image stops being served within minutes.
    image.headers.set("Cache-Control", "public, max-age=300, s-maxage=300");
    return image;
  });
}
