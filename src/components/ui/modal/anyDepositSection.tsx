"use client";

/**
 * "From other networks" in the Crypto wallet Deposit view: coins sent to the
 * RaptorX address on other EVM networks, and their conversion into ETH on
 * Base (src/hooks/useAnyCoinDeposits.ts does the converting). No designer
 * prototype for this: built from the popup's own pieces (the recent
 * withdrawals list, badges, help text).
 */
import { ArrowUpRight } from "lucide-react";
import { StatusBadge } from "@/components/ui/modal/ordersUi";
import { TokenMark, whenText } from "@/components/trading/tradeUi";
import {
  fmtCoin,
  tryDepositNow,
  useAnyDepositProgress,
  useAnyDepositState,
  type ConvertProgress,
} from "@/hooks/useAnyCoinDeposits";
import { CONVERT_FEE_LABEL } from "@/lib/anyDeposit/fee";
import type { AnyDepositConversion, AnyDepositHolding, AnyDepositState } from "@/lib/contracts/anyDeposit";

/** The any-coin deposit state when it covers this wallet, else null (feature off, or another wallet shown). */
export function useAnyDepositFor(address: string | null | undefined): AnyDepositState | null {
  const { data } = useAnyDepositState({ fast: true, enabled: !!address });
  return data?.enabled && data.wallet && address && data.wallet === address.toLowerCase() ? data : null;
}

const usd = (n: number | null) => (n === null ? null : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);

const STEP: Record<ConvertProgress["step"], string> = {
  checking: "Getting the best price",
  approving: "Approving",
  sending: "Sending to the converter",
  arriving: "Arriving on Base",
};

function holdingBadge(
  h: AnyDepositHolding,
  minUsd: number,
  /** The network's own coin (ETH, POL, BNB…), for "Needs gas". */
  gasCoin: string,
): { tone: "up" | "down" | "gold" | "neutral"; text: string; note: string } {
  switch (h.status) {
    case "ready":
      return { tone: "gold", text: "Queued", note: "starting soon" };
    case "converting":
      return { tone: "gold", text: "Converting", note: "on its way" };
    case "small":
      return { tone: "neutral", text: "Kept", note: `below $${minUsd}, send more` };
    case "needs-gas":
      return { tone: "neutral", text: "Needs gas", note: `add a little ${gasCoin} for gas` };
    case "failed":
      return {
        tone: "down",
        text: "Retry later",
        note:
          h.failCode === "no-route"
            ? "no buyer right now"
            : h.failCode === "too-small"
              ? `below $${minUsd}`
              : h.failCode === "gas"
                ? `needs ${gasCoin} for gas`
                : "didn't go through",
      };
  }
}

/**
 * Conversions worth listing: done, running, refunded, or sent and not filled. Attempts that sent nothing
 * show on the coin itself ("Retry later"): a quote that failed on the server never learnt the coin's name
 * or decimals, and listed it as "10,606,081,030,000,000,000 coin" (2026-12-15).
 */
const listed = (c: AnyDepositConversion) =>
  c.status === "success" || c.status === "sent" || c.status === "refunded" || (c.status === "failed" && !!c.depositTxUrl);

export function AnyDepositSection({ state }: { state: AnyDepositState }) {
  const live = useAnyDepositProgress();
  const isLive = (x: { chainId: number; token: string | null }) => !!live && live.chainId === x.chainId && live.token === x.token;
  const holdings = state.holdings.filter((h) => !isLive(h));
  const conversions = state.conversions.filter(listed).slice(0, 4);
  const names = state.chains.map((c) => c.name);

  // the owner asked for less text (2026-12-15): two short lines, the rest behind "Details"
  return (
    <section className="cw-recent cw-any" aria-label="Deposits from other networks">
      <div className="dw-field-head">
        <span className="rx-label">From other networks</span>
      </div>
      <p className="rx-help">
        Coins from other networks turn into ETH automatically. Fee {CONVERT_FEE_LABEL}, min ${state.minUsd}.
        {state.chains.some((c) => !c.sponsored) ? <> Sending a token? Add ~$1 of that network&apos;s gas coin.</> : null}
      </p>
      <details className="cw-any__more">
        <summary className="rx-label">
          Details
          <svg className="cw-any__chev" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <ul className="cw-any__points">
          <li>Networks: {names.join(", ")}.</li>
          <li>Converts while you&apos;re signed in.</li>
          <li>
            Not converted: coins on Base, and your prediction-market cash (USDT, USDC, USD1, BNB on BNB Chain; USDC on
            Polygon).
          </li>
        </ul>
      </details>

      {live ? (
        <p className="cw-any__live" role="status">
          <span className="rx-spin" aria-hidden="true" />
          <span>
            {live.label}: {STEP[live.step]}…
          </span>
        </p>
      ) : null}

      {holdings.length || conversions.length ? (
        <ul>
          {holdings.map((h) => {
            const b = holdingBadge(h, state.minUsd, state.chains.find((c) => c.id === h.chainId)?.nativeSymbol ?? "gas coin");
            return (
              <li key={`h-${h.chainId}-${h.token ?? "native"}`}>
                <div className="cw-any__row">
                  <TokenMark symbol={h.symbol} logo={h.logo} />
                  <span className="cw-recent__t">
                    <b className="rx-num">
                      {fmtCoin(h.amount, h.decimals)} {h.symbol}
                    </b>
                    <small>
                      on {h.chainName}
                      {usd(h.usd) ? <> · <span className="rx-num">{usd(h.usd)}</span></> : null} · {b.note}
                    </small>
                  </span>
                  {h.status === "failed" && h.failCode !== "too-small" ? (
                    // skips the wait after the failed try (the server limits how often)
                    <button
                      type="button"
                      className="rx-btn rx-btn--secondary rx-btn--s"
                      disabled={!!live}
                      onClick={() => tryDepositNow(h)}
                      aria-label={`Try converting ${h.symbol} on ${h.chainName} now`}
                    >
                      Try now
                    </button>
                  ) : (
                    <StatusBadge tone={b.tone}>{b.text}</StatusBadge>
                  )}
                </div>
              </li>
            );
          })}
          {conversions.map((c) => {
            const href = c.fillTxUrl ?? c.depositTxUrl;
            const body = (
              <>
                <TokenMark symbol={c.symbol} />
                <span className="cw-recent__t">
                  <b className="rx-num">
                    {fmtCoin(c.amount, c.decimals)} {c.symbol}
                    {c.status === "success" && c.ethOut ? <> → {fmtCoin(c.ethOut, 18)} ETH</> : null}
                  </b>
                  <small>
                    from {c.chainName}
                    {c.feeUsd !== null ? <> · fee <span className="rx-num">{usd(c.feeUsd)}</span></> : null} · {whenText(c.createdAt)}
                  </small>
                </span>
                <StatusBadge
                  tone={c.status === "success" ? "up" : c.status === "sent" ? "gold" : c.status === "failed" ? "down" : "neutral"}
                >
                  {c.status === "success" ? "Converted" : c.status === "sent" ? "Converting" : c.status === "refunded" ? "Refunded" : "Failed"}
                </StatusBadge>
              </>
            );
            return (
              <li key={c.id}>
                {href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" title="View the transaction">
                    {body}
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <div className="cw-any__row">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {state.unreadChains.length ? (
        <p className="rx-help">Couldn&apos;t check {state.unreadChains.join(", ")}. Retrying.</p>
      ) : null}
    </section>
  );
}
