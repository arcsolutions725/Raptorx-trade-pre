"use client";

import { ArrowLeftRight, X } from "lucide-react";
import clsx from "clsx";
import { BuySellPanel } from "@/components/trading/BuySellPanel";
import { isBaseChainId } from "@/lib/rexscreenerRoutes";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The token a Claw cryptotech payload is about. */
function tokenFromPayload(payload: any | null): {
  address: string | null;
  symbol: string | null;
  name: string | null;
  logoUrl: string | null;
} {
  const token = payload?.token ?? null;
  return {
    address:
      token?.tokenAddress ||
      token?.contractAddress ||
      payload?.report?.contractAddress ||
      payload?.metadata?.contractAddress ||
      null,
    symbol: token?.symbol ?? payload?.report?.ticker ?? null,
    name: token?.name ?? payload?.report?.projectName ?? null,
    logoUrl: token?.logo ?? null,
  };
}

/**
 * True when the payload's token can be traded on RaptorX (Base only): its chain
 * says Base, or no chain is given and the address is an 0x contract. The server
 * still checks on-chain that it is a Base token before quoting.
 */
export function isBaseCryptoPayload(payload: any | null): boolean {
  const { address } = tokenFromPayload(payload);
  if (!address || !/^0x[a-fA-F0-9]{40}$/.test(address)) return false;
  const chain =
    payload?.token?.chainId ??
    payload?.token?.chain ??
    payload?.report?.chain ??
    payload?.metadata?.chain ??
    payload?.report?.metadata?.chain ??
    payload?.dexData?.chainId ??
    payload?.dexData?.chain;
  return chain == null || String(chain).trim() === "" || isBaseChainId(chain);
}

/** A cryptotech payload the Exchange panel opens for: a Base token from a report, an indicator, or a token answer. */
export function isSwapOpenablePayload(payload: any | null): boolean {
  if (!payload || !isBaseCryptoPayload(payload)) return false;
  const hasToken = !!(payload.token?.tokenAddress || payload.token?.contractAddress);
  return (
    (payload.kind === "indicator" && !!payload.analysis) ||
    (payload.kind === "technical_report" && hasToken) ||
    (payload.kind === "token" && hasToken)
  );
}

export function CryptoSwapPanel({
  isOpen,
  onClose,
  payload,
}: {
  isOpen: boolean;
  onClose: () => void;
  payload: any | null;
}) {
  const token = tokenFromPayload(payload);

  const head = (
    <div className="panel__head">
      <span className="claw-mark" aria-hidden="true">
        <ArrowLeftRight className="size-3.5" />
      </span>
      <div className="panel__title">
        <b>Exchange</b>
        <span>Swap tokens instantly · powered by RaptorX</span>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="rx-icon-btn panel-ctl"
        aria-label="Close exchange panel"
        title="Close"
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );

  // Only mounted while the panel is open (it keeps a live price)
  const content = (
    <div className="panel__body">
      <div className="h-full">
        {isOpen ? (
          <BuySellPanel
            key={token.address ?? "none"}
            tokenAddress={token.address}
            symbol={token.symbol}
            name={token.name}
            logoUrl={token.logoUrl}
            onBase={!token.address || isBaseCryptoPayload(payload)}
          />
        ) : (
          <div className="h-full min-h-[200px]" />
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop: third column */}
      <aside
        className={clsx("claw-x hidden lg:block", isOpen && "is-open")}
        aria-label="Exchange"
        aria-hidden={!isOpen}
      >
        <div className="rx-raised claw-x__panel">
          {head}
          {content}
        </div>
      </aside>

      {/* Phones and tablets: bottom sheet */}
      <div
        className={clsx("claw-sheet lg:hidden", isOpen && "is-open")}
        aria-hidden={!isOpen}
      >
        <div className="claw-sheet__scrim" onClick={onClose} />
        <aside
          className="rx-raised claw-sheet__panel"
          aria-label="Exchange"
        >
          <span className="claw-sheet__grip" aria-hidden="true" />
          {head}
          {content}
        </aside>
      </div>
    </>
  );
}
