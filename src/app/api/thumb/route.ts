import { NextRequest } from "next/server";
import { isThumbHost as allowed } from "@/lib/thumb";

export const runtime = "nodejs";

/**
 * Small square thumbnail of a venue market image. Venues ship 1200–1440px originals for 42px tiles; a page
 * of 125 cards decoded ~400 MB of bitmaps and phones killed the tab. Only the venues' image hosts are
 * fetched (no open proxy).
 */
const MAX_BYTES = 15 * 1024 * 1024;

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("u");
  const w = Math.min(256, Math.max(16, Number(req.nextUrl.searchParams.get("w")) || 96));
  let url: URL;
  try {
    url = new URL(raw || "");
  } catch {
    return new Response("bad url", { status: 400 });
  }
  if (url.protocol !== "https:" || !allowed(url.hostname)) {
    return new Response("host not allowed", { status: 400 });
  }

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return new Response("upstream error", { status: 502 });
    if (Number(res.headers.get("content-length")) > MAX_BYTES) {
      return new Response("too large", { status: 502 });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return new Response("too large", { status: 502 });

    const sharp = (await import("sharp")).default;
    const out = await sharp(buf, { limitInputPixels: 8192 * 8192 })
      .resize(w, w, { fit: "cover" })
      .webp({ quality: 78 })
      .toBuffer();

    return new Response(new Uint8Array(out), {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800",
      },
    });
  } catch {
    return new Response("thumbnail failed", { status: 502 });
  }
}
