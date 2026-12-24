"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Link2, Share, Trash2, X } from "lucide-react";
import { usePnlCards } from "@/hooks/trading/usePnl";
import { usePortfolioPerformance } from "@/hooks/trading/usePortfolio";
import { PNL_PERIODS, TRADING_API, type CreatePnlCardRequest, type PnlCard, type PnlPeriod } from "@/lib/contracts/trading";
import { xShareUrl } from "@/lib/trading/client";
import { CARD_H, CARD_W } from "@/lib/trading/cardDesign";
import { drawPnlCard } from "@/lib/trading/pnlCardDraw";
import { pct, pnlUsd, priceFmt, tokenCardLogo, usd } from "./portfolioMath";
import type { PfUser } from "./usePortfolioData";

const PERIODS = PNL_PERIODS;

type Card = {
  title: string;
  sym: string | null;
  address: string | null;
  pnl: number;
  pc: number;
  a: [string, string];
  b: [string, string];
  logo: string | null;
};

/**
 * "Share your PNL" (designer PR #9). The canvas is the live preview of the jungle card; what is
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
  const { card, missing } = useMemo((): { card: Card | null; missing: string | null } => {
    if (!data) return { card: null, missing: null };
    if (scope === "ALL") {
      const x = data.portfolio;
      if (!data.tokens.length) return { card: null, missing: "Make a trade on RaptorX first." };
      if (x.pnlUsd == null) return { card: null, missing: "A price is unavailable right now. Try again shortly." };
      if (x.pnlPct == null) return { card: null, missing: "You had no open positions in this period." };
      return {
        card: {
          title: "Total portfolio",
          sym: null,
          address: null,
          pnl: x.pnlUsd,
          pc: x.pnlPct,
          a: ["Value", usd(x.valueUsd)],
          b: ["Tokens", String(x.tokenCount)],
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
        title: `${t.token.symbol}-USD`,
        sym: t.token.symbol,
        address: t.token.address,
        pnl: t.pnlUsd,
        pc: t.pnlPct,
        a: ["Buy price", t.entryPriceUsd != null ? priceFmt(t.entryPriceUsd) : "—"],
        b: [t.status === "closed" ? "Sell price" : "Current price", t.exitPriceUsd != null ? priceFmt(t.exitPriceUsd) : "—"],
        logo: t.token.logoUrl,
      },
      missing: null,
    };
  }, [data, scope]);

  const draw = useCallback(async () => {
    const cv = canvasRef.current;
    if (!cv || !card) return;
    await drawPnlCard(cv, {
      title: card.title,
      sym: card.sym,
      logo: card.sym ? tokenCardLogo(card.logo, card.address) : null,
      up: card.pnl >= 0,
      big: pct(card.pc),
      usd: showAmt ? pnlUsd(card.pnl) : "",
      label: period === "ALL" ? "All-time PNL" : `${period} PNL`,
      a: card.a[0] === "Value" && !showAmt ? ["Value", "—"] : card.a,
      b: card.b,
      code: showRef ? (user?.referralCode ?? "") : "",
    });
  }, [card, period, showAmt, showRef, user]);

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
      // The art follows the result now; the stored style stays the default so older clients still read the card.
      theme: "gold",
      hideAmounts: !showAmt,
      includeReferral: showRef,
    };
    return { request, key: JSON.stringify([request, card?.pc]) };
  };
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
  const readyCard = (): PnlCard | null => {
    const m = made.current;
    return m && m.key === cardRequest().key ? m.ready : null;
  };
  const cardImage = async (): Promise<Blob> => {
    const madeCard = await ensureCard();
    const res = await fetch(TRADING_API.pnlCardImage(madeCard.id), { cache: "no-store" });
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
      const name = `raptorx-pnl-${(scope === "ALL" ? "portfolio" : (card?.sym ?? "token")).toLowerCase()}-${period.toLowerCase()}.png`;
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
            <canvas ref={canvasRef} width={CARD_W} height={CARD_H} role="img" aria-label={ariaCard} hidden={!card} />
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
            <label className="pf-toggle">
              <input type="checkbox" checked={showAmt} onChange={(e) => setShowAmt(e.target.checked)} />
              <span>Show dollar amounts</span>
            </label>
            {user?.referralCode ? (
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
