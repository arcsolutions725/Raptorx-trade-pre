/**
 * GET (public) -> image/png: a shared PnL card.
 *   default      1320x1600 portrait card (download, copy, the public card page)
 *   ?format=og   1200x630 link preview for X: the portrait card beside a headline
 * Draws only the card's public snapshot, in the jungle layout of designer PR #9
 * (the same layout as the share dialog's canvas preview).
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "@vercel/og";
import { ApiError, handle } from "@/lib/http/apiError";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import type { PnlCard } from "@/lib/contracts/trading";
import { getCard } from "@/lib/trading/cards";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { safeLogoUrl } from "@/lib/trading/market";
import {
  CARD_GOLD,
  CARD_H,
  CARD_TEXT_L,
  CARD_TEXT_W,
  CARD_TEXT_X,
  CARD_W,
  fitCardText,
} from "@/lib/trading/cardDesign";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const OG_W = 1200;
const OG_H = 630;
const TEXT = "#F5F3F0";
const MUTED = "#9FA39E";

/** A file under public/images, resized, as a PNG data URL (read once). */
const fileCache = new Map<string, Promise<string | null>>();
function publicImage(file: string, width: number, height: number): Promise<string | null> {
  const key = `${file}@${width}x${height}`;
  let hit = fileCache.get(key);
  if (!hit) {
    hit = (async () => {
      try {
        const sharp = (await import("sharp")).default;
        const buf = await readFile(path.join(process.cwd(), "public", "images", file));
        const png = await sharp(buf).resize(width, height, { fit: "fill" }).png().toBuffer();
        return `data:image/png;base64,${png.toString("base64")}`;
      } catch {
        return null;
      }
    })();
    fileCache.set(key, hit);
  }
  return hit;
}

/** Instrument Sans, the card's one font. Only the Medium file is on disk; the heavier weights use it too. */
let fontCache: Promise<{ name: string; data: ArrayBuffer; weight: 500 | 600 | 700; style: "normal" }[] | undefined> | null = null;
function cardFonts() {
  fontCache ??= (async () => {
    try {
      const buf = await readFile(path.join(process.cwd(), "public", "fonts", "cards", "InstrumentSans-Medium.ttf"));
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      return ([500, 600, 700] as const).map((weight) => ({ name: "Card", data, weight, style: "normal" as const }));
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
    const res = await fetch(safe, { signal: AbortSignal.timeout(3_000), headers: { accept: "image/*" }, redirect: "follow" });
    if (!res.ok || !res.body || !safeLogoUrl(res.url)) return null;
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
    const png = await sharp(buf, { limitInputPixels: 4096 * 4096 }).resize(140, 140, { fit: "cover" }).png().toBuffer();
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
  `${n >= 0 ? "+" : "-"}${Math.abs(n) >= 1_000_000 ? `${(Math.abs(n) / 1_000_000).toFixed(1)}M` : Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const signedUsd = (n: number) => (n > 0 ? "+" : n < 0 ? "-" : "+") + "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Text a user can influence (names, symbols): printable characters only, bounded. */
const clean = (s: string, max: number) => s.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, "").slice(0, max);

function stamp(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} · ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

type Art = { jungle: string | null; logo: string | null; token: string | null };

/** The 1320x1600 card. Same layout as the dialog's canvas preview (pnlCardDraw). */
function PortraitCard({ card, art }: { card: PnlCard; art: Art }) {
  const up = card.result === "profit";
  const c1 = up ? "#86F7C0" : "#FF9A8A";
  const symbol = card.token ? clean(card.token.symbol, 18) : "";
  const title = card.token ? `${symbol}-USD` : "Total portfolio";
  const pctText = fmtPct(card.pnlPct);
  const big = fitCardText(pctText, 140, CARD_TEXT_W);
  const titleSize = fitCardText(title, 66, CARD_TEXT_W - (card.token ? 88 : 0));
  const label = card.period === "ALL" ? "ALL-TIME PNL" : `${card.period} PNL`;
  const a: [string, string] = card.token
    ? ["Buy price", fmtPrice(card.entryPriceUsd)]
    : ["Value", card.hideAmounts || card.valueUsd == null ? "—" : fmtUsd(card.valueUsd)];
  const b: [string, string] = card.token
    ? [card.positionStatus === "closed" ? "Sell price" : "Current price", fmtPrice(card.exitPriceUsd)]
    : ["Tokens", String(card.tokenCount ?? 0)];
  const code = card.referralCode ? clean(card.referralCode, 24) : "";
  const fact = (pair: [string, string], left: number) => (
    <div
      style={{
        position: "absolute",
        top: 910,
        left,
        width: CARD_TEXT_W / 2,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <div style={{ fontSize: 30, fontWeight: 500, color: CARD_GOLD }}>{pair[0]}</div>
      <div style={{ fontSize: fitCardText(pair[1], 44, CARD_TEXT_W / 2 - 30, 600), fontWeight: 600, color: TEXT, marginTop: 28 }}>{pair[1]}</div>
    </div>
  );

  return (
    <div style={{ width: CARD_W, height: CARD_H, display: "flex", position: "relative", background: "#071311", fontFamily: "Card, sans-serif" }}>
      {art.jungle ? <img src={art.jungle} width={CARD_W} height={CARD_H} style={{ position: "absolute", top: 0, left: 0 }} alt="" /> : null}

      {art.logo ? (
        <img src={art.logo} width={250} height={250} style={{ position: "absolute", top: 56, left: CARD_TEXT_X - 125 }} alt="" />
      ) : null}

      <div style={{ position: "absolute", top: 334, left: CARD_TEXT_L, width: CARD_TEXT_W, height: 74, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {card.token ? (
          art.token ? (
            <img src={art.token} width={70} height={70} style={{ borderRadius: 35, marginRight: 18, objectFit: "cover" }} alt="" />
          ) : (
            <div
              style={{
                width: 70,
                height: 70,
                borderRadius: 35,
                background: "#1c2c28",
                marginRight: 18,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: TEXT,
                fontSize: 24,
                fontWeight: 700,
              }}
            >
              {symbol.slice(0, 2).toUpperCase()}
            </div>
          )
        ) : null}
        <div style={{ fontSize: titleSize, fontWeight: 700, color: TEXT }}>{title}</div>
      </div>

      <div
        style={{
          position: "absolute",
          top: 434,
          left: CARD_TEXT_X - 70,
          width: 140,
          height: 61,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 14,
          border: "1.5px solid rgba(233,196,106,0.45)",
          background: "rgba(233,196,106,0.10)",
          color: CARD_GOLD,
          fontSize: 32,
          fontWeight: 600,
        }}
      >
        Spot
      </div>

      <div style={{ position: "absolute", top: 566, left: CARD_TEXT_L, width: CARD_TEXT_W, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ width: 150, height: 2, background: "linear-gradient(90deg, rgba(233,196,106,0), rgba(233,196,106,0.6))" }} />
        <div style={{ fontSize: 26, fontWeight: 600, color: CARD_GOLD, letterSpacing: 6, margin: "0 22px" }}>{label}</div>
        <div style={{ width: 150, height: 2, background: "linear-gradient(90deg, rgba(233,196,106,0.6), rgba(233,196,106,0))" }} />
      </div>

      <div
        style={{
          position: "absolute",
          top: 640,
          left: CARD_TEXT_L,
          width: CARD_TEXT_W,
          display: "flex",
          justifyContent: "center",
          fontSize: big,
          fontWeight: 700,
          color: c1,
          letterSpacing: -4,
          textShadow: `0 0 44px ${up ? "rgba(47,213,138,0.35)" : "rgba(238,74,67,0.35)"}`,
        }}
      >
        {pctText}
      </div>
      {card.pnlUsd != null ? (
        <div style={{ position: "absolute", top: 777, left: CARD_TEXT_L, width: CARD_TEXT_W, display: "flex", justifyContent: "center", fontSize: 52, fontWeight: 600, color: c1 }}>
          {signedUsd(card.pnlUsd)}
        </div>
      ) : null}

      <div style={{ position: "absolute", top: 890, left: CARD_TEXT_L, width: CARD_TEXT_W, height: 2, background: "rgba(255,255,255,0.12)", display: "flex" }} />
      <div style={{ position: "absolute", top: 1064, left: CARD_TEXT_L, width: CARD_TEXT_W, height: 2, background: "rgba(255,255,255,0.12)", display: "flex" }} />
      <div style={{ position: "absolute", top: 890, left: CARD_TEXT_X, width: 2, height: 175, background: "rgba(255,255,255,0.12)", display: "flex" }} />
      {fact(a, CARD_TEXT_L)}
      {fact(b, CARD_TEXT_X)}

      {code ? (
        <div style={{ position: "absolute", top: 1248, left: CARD_TEXT_L, width: CARD_TEXT_W, display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div style={{ fontSize: 40, fontWeight: 600, color: TEXT }}>Hunt With My Code</div>
          <div style={{ fontSize: fitCardText(code, 104, CARD_TEXT_W), fontWeight: 700, color: "#F0C56A", letterSpacing: 6, marginTop: 18 }}>{code}</div>
        </div>
      ) : (
        <div style={{ position: "absolute", top: 1340, left: CARD_TEXT_L, width: CARD_TEXT_W, display: "flex", justifyContent: "center", fontSize: 40, fontWeight: 600, color: TEXT }}>
          Trade on RaptorX
        </div>
      )}
      <div style={{ position: "absolute", top: 1428, left: CARD_TEXT_L, width: CARD_TEXT_W, display: "flex", justifyContent: "center", fontSize: 44, fontWeight: 500, color: TEXT }}>
        raptorx.trade
      </div>
      <div style={{ position: "absolute", top: 1508, left: CARD_TEXT_L, width: CARD_TEXT_W, display: "flex", justifyContent: "center", fontSize: 30, fontWeight: 500, color: MUTED }}>
        {stamp(card.createdAt)}
      </div>
    </div>
  );
}

/** The X link preview: the portrait card beside the headline, on the same jungle. */
function OgCard({ card, art, portrait }: { card: PnlCard; art: Art; portrait: string }) {
  const up = card.result === "profit";
  const color = up ? "#86F7C0" : "#FF9A8A";
  const what = card.token ? `$${clean(card.token.symbol, 14)}` : "their portfolio";
  const when = card.period === "ALL" ? "all time" : `the last ${card.period}`;
  const pctText = fmtPct(card.pnlPct);
  return (
    <div style={{ width: OG_W, height: OG_H, display: "flex", position: "relative", background: "#071311", fontFamily: "Card, sans-serif" }}>
      {art.jungle ? <img src={art.jungle} width={OG_W} height={OG_H} style={{ position: "absolute", top: 0, left: 0, objectFit: "cover" }} alt="" /> : null}
      <div style={{ position: "absolute", top: 0, left: 0, width: OG_W, height: OG_H, background: "linear-gradient(90deg, rgba(7,19,17,0.15), rgba(7,19,17,0.82))", display: "flex" }} />
      <div style={{ position: "absolute", top: 70, left: 64, width: 620, display: "flex", flexDirection: "column" }}>
        {art.logo ? <img src={art.logo} width={92} height={92} alt="" /> : null}
        <div style={{ fontSize: 34, color: "#D5D8D4", marginTop: 28 }}>{`@${clean(card.username, 18)} is ${up ? "up" : "down"}`}</div>
        <div style={{ fontSize: Math.min(108, fitCardText(pctText, 140, 560) * 0.7), fontWeight: 700, color, lineHeight: 1.05, letterSpacing: -3, marginTop: 6 }}>
          {pctText}
        </div>
        <div style={{ fontSize: 34, color: TEXT, marginTop: 10 }}>{`on ${what} · ${when}`}</div>
        <div style={{ display: "flex", marginTop: 36, padding: "14px 26px", borderRadius: 14, background: CARD_GOLD, color: "#0B0907", fontSize: 26, fontWeight: 700, alignSelf: "flex-start" }}>
          Trade on RaptorX
        </div>
      </div>
      <img src={portrait} width={446} height={540} style={{ position: "absolute", top: 45, left: 710, borderRadius: 22, boxShadow: "0 24px 60px rgba(0,0,0,0.6)" }} alt="" />
    </div>
  );
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    rateLimit(`pnl-card-image:${clientIp(request)}`, 60, 60_000);
    const card = await getCard((await params).id);
    if (!card) throw new ApiError(404, "NOT_FOUND", "This card doesn't exist or was deleted.");
    const og = new URL(request.url).searchParams.get("format") === "og";
    const up = card.result === "profit";
    const [jungle, logo, storedLogo, fonts] = await Promise.all([
      publicImage(`pnl/art-${up ? "profit" : "loss"}.webp`, CARD_W, CARD_H),
      publicImage("pnl/logo.webp", 250, 250),
      logoImage(card.token?.logoUrl ?? null),
      cardFonts(),
    ]);
    const token =
      storedLogo ??
      (card.token ? await logoImage(dexScreenerTokenImageUrl("base", card.token.address) ?? null) : null);
    const art = { jungle, logo, token };
    const portrait = new ImageResponse(<PortraitCard card={card} art={art} />, { width: CARD_W, height: CARD_H, fonts });
    let image: Response = portrait;
    if (og) {
      const sharp = (await import("sharp")).default;
      const small = await sharp(Buffer.from(await portrait.arrayBuffer())).resize(446, 540).png().toBuffer();
      image = new ImageResponse(<OgCard card={card} art={art} portrait={`data:image/png;base64,${small.toString("base64")}`} />, {
        width: OG_W,
        height: OG_H,
        fonts,
      });
    }
    image.headers.set("Cache-Control", "public, max-age=300, s-maxage=300");
    return image;
  });
}
