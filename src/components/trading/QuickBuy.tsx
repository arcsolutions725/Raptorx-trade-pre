"use client";
/**
 * 1-click buy (owner, 2026-12-02: "make this a 1-click buy feature within What's New so traders can buy the coin
 * quickly"): $10 · $25 · $50 · $100 of the token, paid with ETH, USDC or WETH from the RaptorX wallet. One click gets
 * the quote and opens the wallet's own confirmation window (Privy); the trade is then confirmed on Base and shows
 * up in the trade history like any other. Same checks as the swap card (useSwap): only a small sample price is
 * asked for first, to show what each amount buys and to stop the one click on a token the router marks as high
 * risk (the full swap shows why). Styles: styles/pages/quick-buy.css.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrivy } from "@privy-io/react-auth";
import { parseUnits } from "viem";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { useSwap, type SwapStep } from "@/hooks/trading/useSwap";
import { useTradingWallet } from "@/hooks/trading/useTradingWallet";
import { hrefForOrders } from "@/lib/appRoutes";
import { PAY_TOKENS, explorerTxUrl, findPayToken, type PayTokenSymbol } from "@/lib/contracts/trading";
import { shortAmount } from "./tradeUi";
import "@/styles/pages/quick-buy.css";

/** The one-click amounts, in US dollars. */
export const QUICK_BUY_USD = [10, 25, 50, 100] as const;
/** ETH kept back for gas (the swap card's "Max" keeps the same). */
const GAS_RESERVE_WEI = parseUnits("0.0002", 18);
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
/** The sample the estimates are read from. */
const SAMPLE_USD = 25;

const PAY_ORDER = Object.keys(PAY_TOKENS) as PayTokenSymbol[];

const stepText = (step: SwapStep, pay: PayTokenSymbol): string | undefined =>
  ({
    quoting: "Getting your quote…",
    approving: `Approve ${pay} in the wallet window…`,
    signing: "Confirm in the wallet window…",
    confirming: "Confirming on Base…",
  })[step as "quoting" | "approving" | "signing" | "confirming"];

/** `usd` dollars of the pay token in its base units (null: no ETH price yet). WETH is priced as ETH. */
function rawFor(usd: number, pay: PayTokenSymbol, ethUsd: number | null): string | null {
  if (pay === "USDC") return parseUnits(usd.toFixed(2), 6).toString();
  if (!ethUsd || !(ethUsd > 0)) return null;
  return parseUnits((usd / ethUsd).toFixed(15), 18).toString();
}

export function QuickBuy({
  tokenAddress,
  symbol,
  onCustom,
  customLabel = "Other amount",
}: {
  tokenAddress: string | null | undefined;
  symbol: string;
  /** "Other amount": the full swap (the screener's Exchange, or the Exchange page). */
  onCustom?: () => void;
  customLabel?: string;
}) {
  const sym = symbol.replace(/^\$/, "").toUpperCase();
  const address = tokenAddress && ADDRESS_RE.test(tokenAddress) ? tokenAddress : null;
  const isPayment = !!address && !!findPayToken(address);
  const { ready, authenticated, login } = usePrivy();
  const { isAuthenticated: phantomAuth } = usePhantomConnect();
  const signedIn = ready && authenticated;
  const wallet = useTradingWallet({ token: address, enabled: signedIn && !!address && !isPayment });
  const balances = wallet.balances;
  const ethUsd = balances?.native.priceUsd ?? null;

  const [pay, setPay] = useState<PayTokenSymbol>("ETH");
  const payToken = PAY_TOKENS[pay];
  const payBalance = !balances
    ? null
    : pay === "ETH"
      ? balances.native.amount
      : (balances.tokens.find((t) => t.token.address.toLowerCase() === payToken.address.toLowerCase())?.amount ?? null);
  // pay with USDC, then WETH, when there is no ETH to speak of but enough of that
  const choseRef = useRef(false);
  useEffect(() => {
    if (choseRef.current || !balances) return;
    if ((balances.native.valueUsd ?? 0) >= QUICK_BUY_USD[0]) return;
    const valueOf = (p: PayTokenSymbol) =>
      balances.tokens.find((t) => t.token.address.toLowerCase() === PAY_TOKENS[p].address.toLowerCase())?.valueUsd ?? 0;
    const enough = PAY_ORDER.find((p) => p !== "ETH" && valueOf(p) >= QUICK_BUY_USD[0]);
    if (enough) setPay(enough);
  }, [balances]);

  const canTrade = signedIn && !!address && !isPayment && !!wallet.activeAddress;

  /* a small sample price: what each amount buys, and whether the router flags the token */
  const sampleRaw = rawFor(SAMPLE_USD, pay, ethUsd);
  const sample = useSwap(
    { side: "buy", token: address ?? "", payToken: payToken.address, amount: canTrade ? sampleRaw : null },
    { enabled: canTrade },
  );
  const tokensPerUsd = useMemo(() => {
    const p = sample.price;
    if (!p) return null;
    const got = Number(p.buyAmount.amount);
    return got > 0 ? got / SAMPLE_USD : null;
  }, [sample.price]);
  const risk = sample.price?.risk ?? null;
  const highRisk = risk?.level === "danger";

  /* the buy itself */
  const [order, setOrder] = useState<{ usd: number; raw: string; n: number } | null>(null);
  const buy = useSwap(
    { side: "buy", token: address ?? "", payToken: payToken.address, amount: order?.raw ?? null },
    { enabled: false },
  );
  const startedRef = useRef(0);
  const { execute } = buy;
  useEffect(() => {
    if (!order || startedRef.current === order.n) return;
    startedRef.current = order.n;
    void execute();
  }, [order, execute]);

  const busy = buy.busy;
  const doneTrade = buy.step === "done" ? buy.trade : null;

  const fits = (raw: string | null) => {
    if (!raw || !payBalance) return false;
    const have = BigInt(payBalance.raw) - (pay === "ETH" ? GAS_RESERVE_WEI : BigInt(0));
    return BigInt(raw) <= have;
  };
  const amounts = QUICK_BUY_USD.map((usd) => {
    const raw = rawFor(usd, pay, ethUsd);
    return { usd, raw, ok: fits(raw) };
  });
  const noneFit = !!balances && amounts.every((a) => !a.ok);

  if (isPayment) return null;

  const signIn = () => {
    if (phantomAuth || !requestShellAction("account")) login();
  };

  let note: React.ReactNode;
  if (!ready) note = "Loading…";
  else if (!authenticated) note = null;
  else if (!address) note = "This token can't be bought here.";
  else if (!wallet.activeAddress) note = wallet.error ? "Your wallet is unavailable right now." : "Setting up your wallet…";
  else if (busy) note = stepText(buy.step, pay) ?? "Working…";
  else if (doneTrade || buy.step === "done")
    note = (
      <>
        <b className="is-up">
          Bought {doneTrade ? `${shortAmount(doneTrade.tokenAmount.amount)} ${sym}` : sym}
        </b>
        {buy.txHash ? (
          <a href={explorerTxUrl(buy.txHash)} target="_blank" rel="noopener noreferrer">
            BaseScan
          </a>
        ) : null}
        <Link href={hrefForOrders({ venue: "crypto", view: "history", token: address })}>Trade history</Link>
      </>
    );
  else if (buy.error) note = <span className="is-down">{buy.error.message}</span>;
  else if (highRisk) note = <span className="is-down">High risk: {risk?.reasons[0] ?? "check it in the full swap"}. Use the full swap to buy.</span>;
  else if (sample.priceError) note = <span className="is-down">{sample.priceError.message}</span>;
  else if (noneFit) note = `Not enough ${pay} for $${QUICK_BUY_USD[0]}.`;
  else if (payBalance) note = `Balance ${shortAmount(payBalance.amount)} ${pay}`;
  else note = "Loading balance…";

  return (
    <div className="rx-qb" aria-busy={busy || undefined}>
      <div className="rx-qb__head">
        <span className="rx-eyebrow">1-click buy</span>
        {signedIn && address ? (
          <div className="rx-seg rx-seg--mono rx-qb__pay" role="group" aria-label="Pay with">
            {PAY_ORDER.map((k) => (
              <button
                key={k}
                type="button"
                className={`rx-seg__item${pay === k ? " is-active" : ""}`}
                aria-pressed={pay === k}
                disabled={busy}
                onClick={() => {
                  choseRef.current = true;
                  setPay(k);
                  buy.reset();
                }}
              >
                {k}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {!authenticated && ready ? (
        <button type="button" className="rx-btn rx-btn--primary rx-btn--block" onClick={signIn}>
          Log in to buy {sym}
        </button>
      ) : (
        <div className="rx-qb__grid">
          {amounts.map((a) => {
            const est = tokensPerUsd ? tokensPerUsd * a.usd : null;
            const active = busy && order?.usd === a.usd;
            return (
              <button
                key={a.usd}
                type="button"
                className={`rx-qb__amt${active ? " is-busy" : ""}`}
                disabled={!canTrade || busy || !a.ok || highRisk || !a.raw}
                onClick={() => {
                  if (!a.raw) return;
                  buy.reset();
                  setOrder({ usd: a.usd, raw: a.raw, n: Date.now() });
                }}
                aria-label={`Buy $${a.usd} of ${sym}${est ? `, about ${shortAmount(String(est))} ${sym}` : ""}`}
                title={!a.ok && balances ? `Not enough ${pay}` : `Buy $${a.usd} of ${sym}`}
              >
                {active ? <span className="rx-spin" aria-hidden="true" /> : <b className="rx-num">${a.usd}</b>}
                <small className="rx-num">{est ? `≈ ${shortAmount(String(est))}` : sym}</small>
              </button>
            );
          })}
        </div>
      )}

      <p className="rx-qb__note" role="status" aria-live="polite">
        {note}
      </p>
      {noneFit && !busy ? (
        <button type="button" className="rx-btn rx-btn--secondary rx-btn--s" onClick={() => requestShellAction("deposit")}>
          Add funds
        </button>
      ) : null}
      {onCustom ? (
        <button type="button" className="rx-qb__custom" onClick={onCustom}>
          {customLabel}
        </button>
      ) : null}
    </div>
  );
}
