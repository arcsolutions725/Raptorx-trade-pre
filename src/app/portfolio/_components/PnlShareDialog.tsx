"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Link2, Share, Trash2, X } from "lucide-react";
import { animalAvatarSrc } from "@/components/ui/modal/accountUi";
import { tierOf } from "@/components/rewards/tiers";
import { usePnlCards } from "@/hooks/trading/usePnl";
import { usePortfolioPerformance } from "@/hooks/trading/usePortfolio";
import { PNL_PERIODS, TRADING_API, type CardTheme, type CreatePnlCardRequest, type PnlCard, type PnlPeriod } from "@/lib/contracts/trading";
import { xShareUrl } from "@/lib/trading/client";
import { currentSite, referralLink } from "@/lib/referrals/program";
import { CARD_H, CARD_W, cardMascot, fitPctSize } from "@/lib/trading/cardDesign";
import { pct, pnlUsd, priceFmt, proxiedImage, usd } from "./portfolioMath";
import type { PfUser } from "./usePortfolioData";

const PERIODS = PNL_PERIODS;
type Theme = CardTheme;

/** Same as the server image's themes (api/og/pnl/[id]). */
const THEMES: Record<Theme, { bg: [string, string, string]; glow: [number, number, number, number]; accent: string; line: string; chip: string; label: string }> = {
  gold: { bg: ["#241808", "#0E0A06", "#050505"], glow: [255, 184, 0, 0.34], accent: "#FFC23D", line: "rgba(255,209,92,.16)", chip: "rgba(255,194,61,.10)", label: "Gold" },
  claw: { bg: ["#320C0E", "#140707", "#050505"], glow: [227, 49, 31, 0.42], accent: "#FF5A3C", line: "rgba(255,106,19,.18)", chip: "rgba(255,90,60,.10)", label: "Ember" },
  night: { bg: ["#0E1730", "#070A14", "#040507"], glow: [91, 140, 255, 0.32], accent: "#8FB0FF", line: "rgba(143,176,255,.16)", chip: "rgba(143,176,255,.10)", label: "Midnight" },
};

const W = CARD_W;
const H = CARD_H;
const UP = "#45E3A3";
const DOWN = "#FF7A7A";

const imgCache = new Map<string, Promise<HTMLImageElement | null>>();
function loadImg(src: string) {
  let p = imgCache.get(src);
  if (!p) {
    p = new Promise((res) => {
      const i = new window.Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = src;
    });
    imgCache.set(src, p);
  }
  return p;
}

type Card = {
  title: string;
  /** Small outlined tag beside the title: Open / Closed, or the wallet. */
  chip: string;
  pnl: number;
  pc: number;
  rows: [string, string][];
  logo: string | null;
};

/** A filled or stroked rounded rectangle path. */
function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** Soft radial light. */
function glow(c: CanvasRenderingContext2D, x: number, y: number, r: number, [cr, cg, cb]: number[], a: number) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${cr},${cg},${cb},${a})`);
  g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
}

/**
 * "Share your PNL" (design/portfolio.html #pfShare). The canvas is the live preview; what is
 * downloaded, copied or posted is a card made on the server from the user's own trades, so the
 * picture is the one X shows and its numbers can't be edited here.
 */
export function PnlShareDialog({
  open,
  initialScope,
  wallet,
  onClose,
  user,
}: {
  open: boolean;
  /** "ALL" or a token address */
  initialScope: string;
  /** "all" or one of the user's wallets: whose trades the card is about */
  wallet: string;
  onClose: () => void;
  user: PfUser | null;
}) {
  const [scope, setScope] = useState(initialScope);
  const [period, setPeriod] = useState<PnlPeriod>("30D");
  const [theme, setTheme] = useState<Theme>("gold");
  const [showAmt, setShowAmt] = useState(true);
  const [showRef, setShowRef] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [working, setWorking] = useState<"download" | "copy" | "x" | "link" | "delete" | null>(null);
  /** Cards made since the dialog opened: they can be deleted here. */
  const [live, setLive] = useState<PnlCard[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const made = useRef<{ key: string; card: Promise<PnlCard>; ready: PnlCard | null } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) setScope(initialScope);
    else {
      setLive([]);
      setConfirmDelete(false);
      made.current = null;
    }
  }, [open, initialScope]);

  const perf = usePortfolioPerformance(wallet, period, { enabled: open });
  const { create, creating, remove } = usePnlCards();

  // focus, Esc, scroll lock, focus restore
  useEffect(() => {
    if (!open) return;
    lastFocus.current = document.activeElement as HTMLElement | null;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
      lastFocus.current?.focus?.();
    };
  }, [open, onClose]);

  const data = perf.data?.period === period ? perf.data : null;
  const tokens = perf.data?.tokens ?? [];
  /** The card's numbers, or why there is no card for this choice. */
  const { card, missing } = useMemo((): { card: Card | null; missing: string | null } => {
    if (!data) return { card: null, missing: null };
    if (scope === "ALL") {
      const x = data.portfolio;
      if (!data.tokens.length) return { card: null, missing: "Make a trade on RaptorX first." };
      if (x.pnlUsd == null) return { card: null, missing: "A price is unavailable right now. Try again shortly." };
      if (x.pnlPct == null) return { card: null, missing: "You had no open positions in this period." };
      return {
        card: {
          title: "Total Portfolio",
          chip: data.walletLabel,
          pnl: x.pnlUsd,
          pc: x.pnlPct,
          rows: [
            ["Value", usd(x.valueUsd)],
            ["Tokens", String(x.tokenCount)],
          ],
          logo: null,
        },
        missing: null,
      };
    }
    const t = data.tokens.find((x) => x.token.address.toLowerCase() === scope.toLowerCase());
    if (!t) return { card: null, missing: "You have no RaptorX trades in this token." };
    if (t.pnlUsd == null) return { card: null, missing: "A price is unavailable right now. Try again shortly." };
    if (t.pnlPct == null) return { card: null, missing: "You didn't hold this token in this period." };
    return {
      card: {
        title: "$" + t.token.symbol,
        chip: t.status === "closed" ? "Closed" : "Open",
        pnl: t.pnlUsd,
        pc: t.pnlPct,
        rows: [
          ["Entry Price", t.entryPriceUsd != null ? priceFmt(t.entryPriceUsd) : "—"],
          [t.status === "closed" ? "Exit Price" : "Price Now", t.exitPriceUsd != null ? priceFmt(t.exitPriceUsd) : "—"],
        ],
        logo: t.token.logoUrl,
      },
      missing: null,
    };
  }, [data, scope]);

  const refLink = user?.referralCode
    ? referralLink(user.referralCode, currentSite()).replace(/^https?:\/\//, "")
    : null;
  const stamp = (() => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
  })();

  /** The portrait card, laid out like the server image (api/og/pnl/[id]) so the preview is what gets shared. */
  const draw = useCallback(async () => {
    const cv = canvasRef.current;
    const c = cv?.getContext("2d");
    if (!cv || !c || !card) return;
    const th = THEMES[theme];
    const up = card.pnl >= 0;
    const col = up ? UP : DOWN;
    try {
      await Promise.all(['800 120px Archivo', '500 30px "Instrument Sans"'].map((f) => document.fonts.load(f)));
    } catch {
      /* system fonts */
    }
    const [logoImg, avImg, tok, mascot] = await Promise.all([
      loadImg("/images/raptorx-logo.svg"),
      user ? loadImg(animalAvatarSrc(user.username)) : Promise.resolve(null),
      card.logo ? loadImg(proxiedImage(card.logo)) : Promise.resolve(null),
      loadImg(`/images/${cardMascot(up, card.pc)}`),
    ]);
    const DISPLAY = "Archivo, system-ui";
    const UI = '"Instrument Sans", system-ui';
    const spaced = (px: number) => {
      if ("letterSpacing" in c) (c as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${px}px`;
    };
    c.textBaseline = "alphabetic";
    c.textAlign = "left";
    spaced(0);

    // background, light, frame
    const g = c.createLinearGradient(0, 0, W * 0.36, H);
    g.addColorStop(0, th.bg[0]);
    g.addColorStop(0.45, th.bg[1]);
    g.addColorStop(1, th.bg[2]);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    const [gr, gg, gb, ga] = th.glow;
    glow(c, 880, 180, 760, [gr, gg, gb], ga);
    glow(c, 760, 900, 520, up ? [69, 227, 163] : [255, 122, 122], 0.16);
    glow(c, 80, 1350, 620, [gr, gg, gb], 0.12);
    roundRect(c, 29, 29, W - 58, H - 58, 40);
    c.strokeStyle = th.line;
    c.lineWidth = 2;
    c.stroke();

    // header: brand, period pill
    if (logoImg) c.drawImage(logoImg, 76, 76, 94, 80);
    c.fillStyle = "#F5F3F0";
    c.font = `800 40px ${DISPLAY}`;
    spaced(-0.5);
    c.fillText("RaptorX", 188, 130);
    spaced(3);
    c.font = `500 24px ${UI}`;
    const periodText = period === "ALL" ? "ALL-TIME PNL" : `${period} PNL`;
    const pw = c.measureText(periodText).width + 44;
    roundRect(c, W - 76 - pw, 90, pw, 52, 26);
    c.fillStyle = th.chip;
    c.fill();
    c.strokeStyle = th.accent;
    c.lineWidth = 2;
    c.stroke();
    c.fillStyle = th.accent;
    c.fillText(periodText, W - 76 - pw + 22, 124);
    spaced(0);

    // subject: token logo, title, status chip
    let tx = 76;
    const sy = 288;
    if (card.title.startsWith("$")) {
      c.save();
      c.beginPath();
      c.arc(114, sy, 38, 0, Math.PI * 2);
      c.closePath();
      c.fillStyle = th.accent;
      c.fill();
      if (tok) {
        c.clip();
        c.drawImage(tok, 76, sy - 38, 76, 76);
      } else {
        c.fillStyle = "#0B0907";
        c.font = `800 36px ${DISPLAY}`;
        c.textAlign = "center";
        c.fillText(card.title.slice(1, 2), 114, sy + 13);
        c.textAlign = "left";
      }
      c.restore();
      tx = 172;
    }
    c.fillStyle = "#F5F3F0";
    c.font = `800 60px ${DISPLAY}`;
    spaced(-1);
    c.fillText(card.title, tx, sy + 21);
    const tw = c.measureText(card.title).width;
    spaced(0);
    c.font = `500 26px ${UI}`;
    const cw = c.measureText(card.chip).width + 36;
    roundRect(c, tx + tw + 20, sy - 23, cw, 46, 12);
    c.strokeStyle = col;
    c.lineWidth = 2;
    c.stroke();
    c.fillStyle = col;
    c.fillText(card.chip, tx + tw + 38, sy + 9);

    // the number, glowing
    const pctText = pct(card.pc);
    const size = fitPctSize(pctText);
    c.save();
    c.font = `800 ${size}px ${DISPLAY}`;
    spaced(-4);
    c.shadowColor = up ? "rgba(69,227,163,.45)" : "rgba(255,122,122,.45)";
    c.shadowBlur = 48;
    c.fillStyle = col;
    c.fillText(pctText, 66, 370 + size * 0.86);
    c.restore();
    spaced(0);
    if (showAmt) {
      c.globalAlpha = 0.92;
      c.fillStyle = col;
      c.font = `800 56px ${DISPLAY}`;
      c.fillText(pnlUsd(card.pnl), 74, 370 + size + 16 + 48);
      c.globalAlpha = 1;
    }

    // facts, label left and value right (like a receipt)
    card.rows.forEach(([k, v], i) => {
      const top = 720 + i * 73;
      c.fillStyle = "#B3B2B1";
      c.font = `500 30px ${UI}`;
      c.fillText(k, 76, top + 32);
      c.fillStyle = "#F5F3F0";
      c.font = `800 36px ${DISPLAY}`;
      c.textAlign = "right";
      c.fillText(k === "Value" && !showAmt ? "—" : v, 596, top + 34);
      c.textAlign = "left";
      c.fillStyle = "rgba(255,255,255,.08)";
      c.fillRect(76, top + 50, 520, 1);
    });

    if (mascot) c.drawImage(mascot, 560, 640, 500, 500);

    // footer: the sharer, referral code, when
    c.fillStyle = th.line;
    c.fillRect(76, 1150, W - 152, 2);
    const fy = 1226;
    if (user) {
      const tier = tierOf(user.points);
      const ring = c.createLinearGradient(0, fy - 46, 0, fy + 46);
      ring.addColorStop(0, tier.a);
      ring.addColorStop(1, tier.b);
      c.beginPath();
      c.arc(122, fy, 46, 0, Math.PI * 2);
      c.fillStyle = ring;
      c.fill();
      c.beginPath();
      c.arc(122, fy, 42, 0, Math.PI * 2);
      c.fillStyle = "#120C08";
      c.fill();
      if (avImg) {
        c.save();
        c.beginPath();
        c.arc(122, fy, 40, 0, Math.PI * 2);
        c.clip();
        c.drawImage(avImg, 82, fy - 40, 80, 80);
        c.restore();
      }
      c.fillStyle = "#F5F3F0";
      c.font = `800 34px ${DISPLAY}`;
      c.fillText(user.username, 188, fy - 4);
      c.fillStyle = th.accent;
      c.font = `500 22px ${UI}`;
      spaced(2);
      c.fillText(`${tier.name} tier`.toUpperCase(), 188, fy + 30);
      spaced(0);
    }
    c.textAlign = "right";
    if (showRef && user?.referralCode) {
      c.fillStyle = th.accent;
      c.font = `800 34px ${DISPLAY}`;
      c.fillText(user.referralCode, W - 76, fy - 6);
      const codeW = c.measureText(user.referralCode).width;
      c.fillStyle = "#B3B2B1";
      c.font = `500 26px ${UI}`;
      c.fillText("Referral code", W - 76 - codeW - 12, fy - 6);
    } else {
      c.fillStyle = th.accent;
      c.font = `800 30px ${DISPLAY}`;
      c.fillText("raptorx.trade", W - 76, fy - 6);
    }
    c.fillStyle = "#8A8988";
    c.font = `500 22px ${UI}`;
    c.fillText(stamp, W - 76, fy + 30);
    c.textAlign = "left";
  }, [card, theme, period, showAmt, showRef, stamp, user]);

  useEffect(() => {
    if (open) void draw();
  }, [open, draw]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  if (!open || typeof document === "undefined") return null;

  const ariaCard = card ? `PNL card: ${card.title}, ${pct(card.pc)}${showAmt ? `, ${pnlUsd(card.pnl)}` : ""}, ${period}` : "PNL card";

  const cardRequest = () => {
    const request: CreatePnlCardRequest = {
      ...(scope === "ALL" ? { scope: "portfolio" as const } : { scope: "token" as const, token: scope }),
      wallet,
      period,
      theme,
      hideAmounts: !showAmt,
      includeReferral: showRef,
    };
    return { request, key: JSON.stringify([request, card?.pc]) };
  };
  /** The shared card for what is chosen now: made once, then reused for download, copy and X. */
  const ensureCard = (): Promise<PnlCard> => {
    const { request, key } = cardRequest();
    if (made.current?.key === key) return made.current.card;
    const entry: { key: string; card: Promise<PnlCard>; ready: PnlCard | null } = { key, card: create(request), ready: null };
    made.current = entry;
    entry.card.then(
      (c) => {
        entry.ready = c;
        setLive((l) => [...l, c]);
      },
      () => {
        if (made.current === entry) made.current = null;
      },
    );
    return entry.card;
  };
  /** The card for what is chosen now if it's already made, so X can open right inside the tap. */
  const readyCard = (): PnlCard | null => {
    const m = made.current;
    return m && m.key === cardRequest().key ? m.ready : null;
  };
  const cardImage = async (): Promise<Blob> => {
    const made = await ensureCard();
    // same origin: the path, not the full URL (which is the public site's)
    const res = await fetch(TRADING_API.pnlCardImage(made.id), { cache: "no-store" });
    if (!res.ok) throw new Error("Couldn't create the image");
    const blob = await res.blob();
    return blob.type === "image/png" ? blob : new Blob([blob], { type: "image/png" });
  };
  const run = async (what: "download" | "copy" | "x" | "link", fn: () => Promise<void>) => {
    if (working || !card) return;
    setWorking(what);
    try {
      await fn();
    } catch (err) {
      setToast(err instanceof Error && err.message ? err.message : "Couldn't create the image");
    } finally {
      setWorking(null);
    }
  };

  const download = () =>
    run("download", async () => {
      const blob = await cardImage();
      const name = `raptorx-pnl-${(scope === "ALL" ? "portfolio" : (card?.title.slice(1) ?? "token")).toLowerCase()}-${period.toLowerCase()}.png`;
      const file = new File([blob], name, { type: "image/png" });
      const phone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (phone && typeof navigator.share === "function" && nav.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "RaptorX P&L" });
          setToast("Save the image to Photos");
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.download = name;
      a.href = url;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setToast("Image downloaded");
    });
  const copyImage = () =>
    run("copy", async () => {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        throw new Error("Copy not supported here, use Download");
      }
      // the promise goes straight into the item: Safari only allows copying inside the click
      const image = cardImage();
      let failed: unknown = null;
      image.catch((e) => (failed = e));
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      } catch {
        throw failed ?? new Error("Copy not supported here, use Download");
      }
      setToast("Image copied");
    });
  const copyLink = () =>
    run("link", async () => {
      const text = ensureCard().then((c) => c.shareUrl);
      let failed: unknown = null;
      text.catch((e) => (failed = e));
      try {
        // the promise goes straight into the item: Safari only allows copying inside the click
        if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
          const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
          await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
        } else {
          await navigator.clipboard.writeText(await text);
        }
      } catch {
        throw failed ?? new Error("Copy not supported here, use Post on X");
      }
      setToast("Link copied");
    });
  /** Takes back every card made in this dialog: their links and images stop working. */
  const deleteCards = async () => {
    if (working) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setWorking("delete");
    const kept: PnlCard[] = [];
    for (const c of live) {
      try {
        await remove(c.id);
      } catch {
        kept.push(c);
      }
    }
    made.current = null;
    setLive(kept);
    setConfirmDelete(false);
    setWorking(null);
    setToast(kept.length ? "Couldn't delete it. Try again" : live.length > 1 ? "Shared cards deleted" : "Shared card deleted");
  };
  /**
   * X opens in a tab of its own ("noopener"). It used to open a blank tab inside the tap and send it
   * to X once the card existed, but a tab opened that way stays tied to this page: on Android, X's
   * heavy web page then ran in this page's process and could crash both ("Aw, Snap!" on return).
   */
  const openX = (c: PnlCard) => {
    window.open(xShareUrl(c), "_blank", "noopener,noreferrer");
  };
  const postOnX = () => {
    const ready = readyCard();
    if (ready) {
      openX(ready);
      return;
    }
    void run("x", async () => {
      const c = await ensureCard();
      // Browsers only open a new tab shortly after a tap. If that moment has passed while the card
      // was being made, the card is ready now and the next tap opens X straight away.
      if ("userActivation" in navigator && !navigator.userActivation.isActive) {
        setToast("Your card is ready. Tap Post on X again");
        return;
      }
      openX(c);
    });
  };
  const blocked = !card || working != null;

  return createPortal(
    <div className="rx-pf pf-share">
      <div className="pf-share__scrim" onClick={onClose} aria-hidden="true" />
      <div className="pf-share__dlg rx-raised" role="dialog" aria-modal="true" aria-labelledby="pfShareTitle">
        <div className="pf-share__head">
          <h2 className="pf-h2" id="pfShareTitle">
            Share your PNL
          </h2>
          <button ref={closeRef} className="rx-icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="pf-share__body">
          <div className="pf-share__preview">
            <canvas ref={canvasRef} width={W} height={H} role="img" aria-label={ariaCard} hidden={!card} />
            {!card ? (
              <div className={`pf-share__none${perf.isFetching && !missing ? " rx-skel" : ""}`} role="status">
                {missing ?? (perf.isError ? perf.error.message : perf.isFetching ? "" : "No card for this choice.")}
              </div>
            ) : null}
          </div>
          <div className="pf-share__opts">
            <label className="pf-field">
              <span className="pf-k">Show</span>
              <select className="pf-select" value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="ALL">Total portfolio</option>
                {tokens.map((t) => (
                  <option key={t.token.address} value={t.token.address}>
                    ${t.token.symbol} · {t.token.name}
                  </option>
                ))}
                {/* until the list has loaded, the token the dialog was opened on */}
                {scope !== "ALL" && !tokens.some((t) => t.token.address === scope) ? <option value={scope}>Token</option> : null}
              </select>
            </label>
            <div className="pf-field">
              <span className="pf-k">Period</span>
              <div className="rx-seg" role="group" aria-label="Period">
                {PERIODS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`rx-seg__item${period === p ? " is-active" : ""}`}
                    aria-pressed={period === p}
                    onClick={() => setPeriod(p)}
                  >
                    {p === "ALL" ? "All" : p}
                  </button>
                ))}
              </div>
            </div>
            <div className="pf-field">
              <span className="pf-k">Style</span>
              <div className="pf-themes" role="radiogroup" aria-label="Card style">
                {(Object.keys(THEMES) as Theme[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={theme === t}
                    className={`pf-theme pf-theme--${t}`}
                    onClick={() => setTheme(t)}
                  >
                    <i />
                    {THEMES[t].label}
                  </button>
                ))}
              </div>
            </div>
            <label className="pf-toggle">
              <input type="checkbox" checked={showAmt} onChange={(e) => setShowAmt(e.target.checked)} />
              <span>Show dollar amounts</span>
            </label>
            {refLink ? (
              <label className="pf-toggle">
                <input type="checkbox" checked={showRef} onChange={(e) => setShowRef(e.target.checked)} />
                <span>Add my referral link</span>
              </label>
            ) : null}
            <div className="pf-share__acts">
              <button className="rx-btn rx-btn--primary rx-btn--block" type="button" onClick={download} disabled={blocked} aria-busy={working === "download" || undefined}>
                {working === "download" ? <span className="rx-spin" aria-hidden="true" /> : <Share className="size-3.5" aria-hidden="true" />}
                {working === "download" && creating ? "Making your card…" : "Download image"}
              </button>
              <div className="pf-share__row">
                <button className="rx-btn rx-btn--secondary" type="button" onClick={copyImage} disabled={blocked} aria-busy={working === "copy" || undefined}>
                  {working === "copy" ? <span className="rx-spin" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
                  Copy image
                </button>
                <button className="rx-btn rx-btn--secondary" type="button" onClick={postOnX} disabled={blocked} aria-busy={working === "x" || undefined}>
                  <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M17.8 3h3.1l-6.8 7.8L22 21h-6.2l-4.9-6.4L5.3 21H2.2l7.3-8.3L2 3h6.4l4.4 5.8zm-1.1 16.2h1.7L7.4 4.7H5.6z"
                      fill="currentColor"
                    />
                  </svg>
                  Post on X
                </button>
              </div>
              <button className="rx-btn rx-btn--secondary rx-btn--block" type="button" onClick={copyLink} disabled={blocked} aria-busy={working === "link" || undefined}>
                {working === "link" ? <span className="rx-spin" aria-hidden="true" /> : <Link2 className="size-3.5" aria-hidden="true" />}
                Copy link
              </button>
              {live.length ? (
                <button
                  className={`rx-btn rx-btn--block ${confirmDelete ? "rx-btn--danger" : "rx-btn--ghost"}`}
                  type="button"
                  onClick={() => void deleteCards()}
                  disabled={working != null}
                  aria-busy={working === "delete" || undefined}
                >
                  {working === "delete" ? <span className="rx-spin" aria-hidden="true" /> : <Trash2 className="size-3.5" aria-hidden="true" />}
                  {confirmDelete ? "Delete for good? Links stop working" : live.length > 1 ? `Delete the ${live.length} cards you just shared` : "Delete the card you just shared"}
                </button>
              ) : null}
              <p className="pf-note">Sharing makes a public card: anyone with the link can see it. It never shows your wallet address.</p>
            </div>
          </div>
        </div>
      </div>
      <div className="pf-toast-host" aria-live="polite">
        {toast ? (
          <span className="rx-toast">
            <Check className="size-4 text-rx-up" aria-hidden="true" />
            {toast}
          </span>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
