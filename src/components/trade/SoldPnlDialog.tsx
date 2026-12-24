"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Copy, Share, X } from "lucide-react";
import { XLogoIcon, xPostUrl } from "@/components/ui/brandIcons";
import { CARD_H, CARD_W } from "@/lib/trading/cardDesign";
import { drawPnlCard } from "@/lib/trading/pnlCardDraw";
import { pct, pnlUsd, priceFmt, tokenCardLogo } from "@/app/portfolio/_components/portfolioMath";
import type { TradeCardState } from "@/lib/tradeCard";

/**
 * Realized PNL card after a crypto sell (designer PR #9). Download, copy and Post on X use this
 * picture: the sell just happened, and the numbers are the ones on the confirmation.
 */
export function SoldPnlDialog({
  trade,
  referralCode,
  referralLink,
  onClose,
}: {
  trade: TradeCardState;
  referralCode: string;
  referralLink: string;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  const buy = trade.buyPrice ?? 0;
  const sell = trade.price ?? 0;
  const qty = Number(trade.qty ?? 0);
  const pc = buy > 0 ? (sell / buy - 1) * 100 : 0;
  const pnl = qty * (sell - buy);
  const up = pnl >= 0;
  const sym = trade.sym ?? "";

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    void drawPnlCard(cv, {
      title: `${sym}-USD`,
      sym,
      logo: tokenCardLogo(trade.logo, trade.address),
      up,
      big: pct(pc),
      usd: pnlUsd(pnl),
      label: "Realized PNL",
      a: ["Buy price", priceFmt(buy)],
      b: ["Sell price", priceFmt(sell)],
      code: referralCode,
    });
  }, [trade, sym, up, pc, pnl, buy, sell, referralCode]);

  useEffect(() => {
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
    };
  }, [onClose]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 1800);
    return () => clearTimeout(t);
  }, [toast]);

  const blobOf = () =>
    new Promise<Blob>((resolve, reject) => {
      const cv = canvasRef.current;
      if (!cv) return reject(new Error("Couldn't create the image"));
      cv.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't create the image"))), "image/png");
    });

  const download = async () => {
    try {
      const blob = await blobOf();
      const name = `raptorx-pnl-${sym.toLowerCase()}.png`;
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
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Couldn't create the image");
    }
  };

  const copyImage = async () => {
    try {
      if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        throw new Error("Copy not supported here, use Download");
      }
      const image = blobOf();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      setToast("Image copied");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Copy not supported here, use Download");
    }
  };

  const post = `${up ? "Up" : "Down"} ${pct(pc)} on $${sym} with RaptorX\n\nTrade with me: ${referralLink}`;

  return createPortal(
    <div className="pnlm">
      <div className="pnlm__scrim" onClick={onClose} aria-hidden="true" />
      <div className="pnlm__dlg rx-raised" role="dialog" aria-modal="true" aria-labelledby="pnlmT">
        <div className="pnlm__head">
          <h2 className="pnlm__t" id="pnlmT">
            Share your PNL
          </h2>
          <button ref={closeRef} className="rx-icon-btn" type="button" aria-label="Close" onClick={onClose}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="pnlm__prev">
          <canvas ref={canvasRef} width={CARD_W} height={CARD_H} role="img" aria-label={`Realized PNL card: $${sym}, ${pct(pc)}`} />
        </div>
        <div className="pnlm__acts">
          <button className="rx-btn rx-btn--primary rx-btn--block" type="button" onClick={() => void download()}>
            <Share className="size-3.5" aria-hidden="true" />
            Download image
          </button>
          <div className="pnlm__row">
            <button className="rx-btn rx-btn--secondary" type="button" onClick={() => void copyImage()}>
              <Copy className="size-3.5" aria-hidden="true" />
              Copy image
            </button>
            <a className="rx-btn rx-btn--secondary" href={xPostUrl(post)} target="_blank" rel="noopener noreferrer">
              <XLogoIcon size={14} />
              Post on X
            </a>
          </div>
        </div>
      </div>
      {toast ? (
        <div className="pf-toast-host" aria-live="polite">
          <span className="rx-toast">
            <Check className="size-4 text-rx-up" aria-hidden="true" />
            {toast}
          </span>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
