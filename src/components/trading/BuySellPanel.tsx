"use client";
/**
 * The swap card (design/js/swap.js, components.css "swap widget"): buy or sell one Base token
 * through 0x with the user's RaptorX (Privy) wallet.
 *
 * All trading logic lives in useSwap (price, quote, exact approval, signing in Privy, on-chain
 * confirm) and useTradingWallet (wallet, balances). This file is only the form: amounts stay in
 * base units, and nothing here builds or changes a transaction.
 * Styles: styles/pages/swap.css (.rx-swap).
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { getAccessToken, usePrivy } from "@privy-io/react-auth";
import { showSuccessNotification } from "@/components/ui/notification";
import { formatUnits, parseUnits } from "viem";
import { Check, ChevronDown, ExternalLink, Settings2, Wallet } from "lucide-react";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { useSwap, type SwapStep } from "@/hooks/trading/useSwap";
import { useTradingWallet } from "@/hooks/trading/useTradingWallet";
import { hrefForOrders } from "@/lib/appRoutes";
import { dexScreenerTokenImageUrl } from "@/lib/api/dexscreener";
import { PROFIT_MIN_RETURN_PCT, SWAP_POINTS_MIN_USD, calculateSwapPoints } from "@/lib/points/swapPoints";
import {
  NATIVE_ETH_ADDRESS,
  PAY_TOKENS,
  SLIPPAGE,
  explorerTxUrl,
  findPayToken,
  type PayTokenSymbol,
  type SwapPrice,
  type TokenAmount,
  type TokenInfo,
} from "@/lib/contracts/trading";
import { PositionStrip } from "./PositionStrip";
import { LimitOrderTicket } from "./LimitOrderTicket";
import { TokenMark, shortAddress, shortAmount as short, usdText as usd } from "./tradeUi";
import "@/styles/pages/swap.css";

interface BuySellPanelProps {
  tokenAddress?: string | null;
  symbol?: string | null;
  name?: string | null;
  logoUrl?: string | null;
  /** False when the token is known to be on another chain. */
  onBase?: boolean;
  /** "large": the Exchange page's centre card. "card": flush inside another card (Full Report rail). */
  variant?: "default" | "large" | "card";
  /** The page has its own token list (the Exchange page): the token opens it. */
  onChooseToken?: () => void;
}

/** ETH kept back by "Max" so the wallet can still pay for gas. */
const GAS_RESERVE_WEI = parseUnits("0.0002", 18);
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const PAY_LOGO: Record<PayTokenSymbol, string> = {
  ETH: "/images/tokens/eth.webp",
  USDC: "/images/tokens/usdc.webp",
  WETH: "/images/tokens/weth.webp",
};

const STEP_LABEL: Partial<Record<SwapStep, string>> = {
  quoting: "Getting your quote…",
  approving: "Approving…",
  signing: "Sending…",
  confirming: "Confirming on Base…",
};

/** Typed text -> base units; null while it isn't a valid positive amount. */
function toRaw(text: string, decimals: number | null): string | null {
  if (decimals == null || !/^\d*\.?\d*$/.test(text) || !/[1-9]/.test(text)) return null;
  const [, fraction = ""] = text.split(".");
  if (fraction.length > decimals) return null;
  try {
    const raw = parseUnits(text.startsWith(".") ? `0${text}` : text, decimals);
    return raw > BigInt(0) ? raw.toString() : null;
  } catch {
    return null;
  }
}

const coinLogo = (t: TokenInfo) => t.logoUrl || dexScreenerTokenImageUrl("base", t.address) || null;

const pctOf = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

/** The design's swap glyph (#i-swap). */
const IconFlip = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 7h12l-3-3M17 17H5l3 3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function Alert({ tone, children }: { tone: "warn" | "down" | "muted"; children: ReactNode }) {
  return (
    <div className={`swap__alert swap__alert--${tone}`} role={tone === "muted" ? "note" : "alert"}>
      {children}
    </div>
  );
}

export function BuySellPanel({
  tokenAddress,
  symbol,
  name,
  logoUrl,
  onBase = true,
  variant = "default",
  onChooseToken,
}: BuySellPanelProps) {
  const [orderKind, setOrderKind] = useState<"market" | "limit">("market");
  const { authenticated } = usePrivy();
  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const token = await getAccessToken();
        if (!token || cancelled) return;
        const res = await fetch("/api/limit-orders/notices", {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as { notices?: { id: string; status: string; message: string }[] };
        const notices = data.notices ?? [];
        for (const item of notices) {
          showSuccessNotification(`Limit order ${item.status.toLowerCase()}`, item.message, { position: "top-right" });
        }
        if (notices.length) {
          await fetch("/api/limit-orders/notices", {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
            body: JSON.stringify({ ids: notices.map((item) => item.id) }),
          });
        }
      } catch {
        // Notices are optional; the ticket still shows order status.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authenticated]);
  const address = tokenAddress && ADDRESS_RE.test(tokenAddress) ? tokenAddress : null;
  const isPayment =
    !!address && findPayToken(address) !== undefined;
  const notOnBase = !!tokenAddress && (!address || !onBase);
  const blocked =
    notOnBase
      ? "RaptorX trades Base tokens only. This token isn't on Base."
      : isPayment
        ? "ETH, WETH and USDC are what you pay with. Pick another token to buy or sell."
        : null;
  const tradeAddress = blocked ? null : address;
  return (
    <div className={`rx-swap${variant === "default" ? "" : ` rx-swap--${variant}`}`}>
      <div className="swap__modes" role="group" aria-label="Market or limit">
        <button type="button" className={`rx-chip${orderKind === "market" ? " is-active" : ""}`} aria-pressed={orderKind === "market"} onClick={() => setOrderKind("market")}>
          Market
        </button>
        <button type="button" className={`rx-chip${orderKind === "limit" ? " is-active" : ""}`} aria-pressed={orderKind === "limit"} onClick={() => setOrderKind("limit")}>
          Limit
        </button>
      </div>
      {orderKind === "market" ? (
        <SwapForm
          address={tradeAddress}
          symbolHint={symbol?.replace(/^\$/, "") || null}
          name={name ?? null}
          logoUrl={logoUrl ?? null}
          blocked={blocked}
          notOnBase={notOnBase}
          onChooseToken={onChooseToken}
        />
      ) : (
        <LimitOrderTicket address={tradeAddress} symbol={symbol?.replace(/^\$/, "") || null} logoUrl={logoUrl ?? null} />
      )}
    </div>
  );
}

function SwapForm({
  address,
  symbolHint,
  name,
  logoUrl,
  blocked,
  notOnBase,
  onChooseToken,
}: {
  address: string | null;
  symbolHint: string | null;
  name: string | null;
  logoUrl: string | null;
  blocked: string | null;
  /** the token is on another chain (blocked for that reason, not because it's ETH / WETH / USDC) */
  notOnBase: boolean;
  onChooseToken?: () => void;
}) {
  const id = useId();
  const { ready, authenticated, login } = usePrivy();
  const { isAuthenticated: phantomAuth } = usePhantomConnect();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [pay, setPay] = useState<PayTokenSymbol>("ETH");
  const [text, setText] = useState("");
  const [slippage, setSlippage] = useState<number | null>(null); // null = Auto
  const [customSlippage, setCustomSlippage] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [payMenu, setPayMenu] = useState(false);
  const [riskAccepted, setRiskAccepted] = useState(false);
  /** A coin the wallet holds, picked to pay with on a buy (instead of ETH / USDC / WETH). */
  const [payWith, setPayWith] = useState<TokenInfo | null>(null);
  const payRef = useRef<HTMLDivElement>(null);

  // without a token there is nothing to trade: no wallet calls either
  const wallet = useTradingWallet({ token: address, enabled: !!address });
  const payToken = PAY_TOKENS[pay];
  const balances = wallet.balances;
  const sameAddr = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const entryOf = (a: string) => balances?.tokens.find((t) => sameAddr(t.token.address, a)) ?? null;
  /** Buying with a held coin: it is sold for ETH, then that ETH buys the token (two swaps, one button). */
  const via = side === "buy" && payWith && address && !sameAddr(payWith.address, address) ? payWith : null;
  const payEntry = !balances ? null : via ? entryOf(via.address) : pay === "ETH" ? balances.native : entryOf(payToken.address);
  const held = address ? entryOf(address) : null;
  /** Coins bought on RaptorX that are still in the wallet: they can pay for a buy too. */
  const heldCoins =
    side === "buy" && balances
      ? balances.tokens.filter(
          (t) => !findPayToken(t.token.address) && t.amount.raw !== "0" && (!address || !sameAddr(t.token.address, address)),
        )
      : [];
  const spendEntry = side === "buy" ? payEntry : held;
  const spendBalance: TokenAmount | null = spendEntry?.amount ?? null;
  const spendDecimals = side === "buy" ? (via ? via.decimals : payToken.decimals) : (held?.amount.decimals ?? null);
  const raw = toRaw(text, spendDecimals);

  const live = !!wallet.activeAddress && !!address;
  const slip = slippage ?? undefined;
  const direct = useSwap(
    { side, token: address ?? "", payToken: payToken.address, amount: address && !via ? raw : null, slippageBps: slip },
    { enabled: live && !via },
  );
  // paying with a held coin: sell it for ETH, then buy with the ETH it brought
  const sellLeg = useSwap(
    { side: "sell", token: via?.address ?? "", payToken: NATIVE_ETH_ADDRESS, amount: via ? raw : null, slippageBps: slip },
    { enabled: live && !!via },
  );
  const [buyAmount, setBuyAmount] = useState<string | null>(null);
  const [buyDue, setBuyDue] = useState(false);
  const [viaPhase, setViaPhase] = useState<"idle" | "selling" | "buying" | "bought" | "stopped">("idle");
  const buyLeg = useSwap(
    {
      side: "buy",
      token: address ?? "",
      payToken: NATIVE_ETH_ADDRESS,
      amount: via ? (buyAmount ?? sellLeg.price?.buyAmount.raw ?? null) : null,
      slippageBps: slip,
    },
    { enabled: live && !!via },
  );
  // the buy runs on the render that has the ETH amount the sale brought in
  const runBuy = buyLeg.execute;
  useEffect(() => {
    if (!buyDue) return;
    setBuyDue(false);
    void runBuy().then((res) => setViaPhase(res ? "bought" : "stopped"));
  }, [buyDue, runBuy]);

  const runVia = async () => {
    const ethBefore = BigInt(balances?.native.amount.raw ?? "0");
    setViaPhase("selling");
    const res = await sellLeg.execute();
    const sold = res?.status === "confirmed" ? res.trade : null;
    if (!sold) {
      setViaPhase("idle");
      return;
    }
    let eth = BigInt(sold.payAmount.raw);
    // a wallet with next to no ETH pays the buy's network fee out of what the sale brought in
    if (ethBefore < GAS_RESERVE_WEI && eth > GAS_RESERVE_WEI * BigInt(2)) eth -= GAS_RESERVE_WEI;
    setBuyAmount(eth.toString());
    setBuyDue(true);
    setViaPhase("buying");
  };

  const sold = sellLeg.trade;
  const viaError =
    viaPhase === "idle"
      ? sellLeg.error
      : (viaPhase === "stopped" || viaPhase === "bought") && sold && (buyLeg.error || viaPhase === "stopped")
        ? new Error(
            `Your ${short(sold.tokenAmount.amount)} ${sold.token.symbol} was sold for ${short(sold.payAmount.amount)} ETH, but the buy ${
              buyLeg.error ? `didn't go through: ${buyLeg.error.message.replace(/\.$/, "")}` : "was cancelled"
            }. The ETH is in your wallet.`,
          )
        : null;
  const viaStep: SwapStep =
    viaPhase === "selling"
      ? sellLeg.busy
        ? sellLeg.step
        : "quoting"
      : viaPhase === "buying"
        ? buyLeg.busy
          ? buyLeg.step
          : "quoting"
        : viaPhase === "bought"
          ? buyLeg.step
          : viaPhase === "stopped" || sellLeg.step === "error"
            ? "error"
            : "idle";
  const viaPrice = useMemo((): SwapPrice | null => {
    const a = sellLeg.price;
    const b = buyLeg.price;
    if (!a || !b) return null;
    const spent = Number(a.sellAmount.amount);
    const impact =
      a.priceImpactBps != null && b.priceImpactBps != null
        ? Math.round((1 - (1 - a.priceImpactBps / 10_000) * (1 - b.priceImpactBps / 10_000)) * 10_000)
        : null;
    return {
      ...b,
      sellToken: a.sellToken,
      sellAmount: a.sellAmount,
      rate:
        spent > 0
          ? (Number(b.buyAmount.amount) / spent).toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 6 })
          : "0",
      priceImpactBps: impact,
      route: a.route && b.route ? { path: [...a.route.path, ...b.route.path.slice(1)], sources: Array.from(new Set([...a.route.sources, ...b.route.sources])) } : null,
      fees: {
        platform: null,
        router: null,
        networkWei: null,
        networkUsd: a.fees.networkUsd != null && b.fees.networkUsd != null ? a.fees.networkUsd + b.fees.networkUsd : null,
      },
      approval: a.approval,
      balance: a.balance,
    };
  }, [sellLeg.price, buyLeg.price]);
  const swap = via
    ? {
        price: viaPrice,
        priceLoading: sellLeg.priceLoading || buyLeg.priceLoading,
        priceError: sellLeg.priceError ?? buyLeg.priceError,
        step: viaStep,
        busy: viaPhase === "selling" || viaPhase === "buying",
        error: viaError,
        result: viaPhase === "bought" ? buyLeg.result : null,
        trade: viaPhase === "bought" ? buyLeg.trade : null,
        txHash: viaPhase === "idle" ? sellLeg.txHash : buyLeg.txHash,
        execute: runVia,
        reset: () => {
          sellLeg.reset();
          buyLeg.reset();
          setBuyAmount(null);
          setBuyDue(false);
          setViaPhase("idle");
        },
      }
    : direct;
  const { price, step, busy } = swap;
  /** Fees of every swap in the trade (both of them when paying with a held coin), in USD. */
  const priceFees = via ? [sellLeg.price, buyLeg.price] : [price];

  const symbol = symbolHint || held?.token.symbol || (side === "buy" ? price?.buyToken.symbol : price?.sellToken.symbol) || (address ? "Token" : "Select");
  const paySymbol = via ? via.symbol : pay;
  const spendSymbol = side === "buy" ? (via ? via.symbol : payToken.symbol) : symbol;
  const receiveSymbol = side === "buy" ? symbol : payToken.symbol;
  const overBalance = !!raw && !!spendBalance && BigInt(raw) > BigInt(spendBalance.raw);
  const livePrice = raw ? price : null;
  const danger = livePrice?.risk.level === "danger";
  const customBad =
    customSlippage !== "" &&
    !(Number(customSlippage) * 100 >= SLIPPAGE.minBps && Number(customSlippage) * 100 <= SLIPPAGE.maxBps);

  // A new token, side or amount needs a fresh look at the risk warning.
  useEffect(() => setRiskAccepted(false), [address, side, text]);
  const { reset } = swap;
  useEffect(() => {
    if (step === "error") reset();
    // Only clear an old error when the user changes the trade.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side, pay, payWith, text, slippage]);

  // ETH / USDC menu: close on outside click and Esc
  useEffect(() => {
    if (!payMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!payRef.current?.contains(e.target as Node)) setPayMenu(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setPayMenu(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [payMenu]);

  const logIn = () => {
    // signed in with Phantom only: trading needs a RaptorX (Privy) account
    if (phantomAuth || !requestShellAction("account")) login();
  };

  const flip = () => {
    setSide((s) => (s === "buy" ? "sell" : "buy"));
    setText("");
  };

  /** The 25% / 50% / Max button that filled the amount: highlighted until the amount changes (owner, 2026-12-04). */
  const [picked, setPicked] = useState<{ pct: number; text: string } | null>(null);
  const pickedPct = picked && picked.text === text ? picked.pct : null;

  const setFraction = (pct: number) => {
    if (!spendBalance) return;
    let amount = (BigInt(spendBalance.raw) * BigInt(pct)) / BigInt(100);
    if (side === "buy" && pay === "ETH" && !via) {
      const max = BigInt(spendBalance.raw) - GAS_RESERVE_WEI;
      if (amount > max) amount = max > BigInt(0) ? max : BigInt(0);
    }
    const next = formatUnits(amount, spendBalance.decimals);
    setText(next);
    setPicked({ pct, text: next });
  };

  const signedIn = ready && authenticated;
  const cta = useMemo((): { label: string; disabled: boolean; login?: boolean } => {
    if (busy) return { label: STEP_LABEL[step] ?? "Working…", disabled: true };
    if (blocked) return { label: "Can't trade this token", disabled: true };
    if (!ready) return { label: "Loading…", disabled: true };
    if (!authenticated) return { label: "Log in to trade", disabled: false, login: true };
    if (!address) return { label: "Pick a token", disabled: true };
    if (!wallet.activeAddress) return { label: wallet.error ? "Wallet unavailable" : "Setting up your wallet…", disabled: true };
    if (!text) return { label: "Enter an amount", disabled: true };
    if (side === "sell" && !held) return { label: balances ? `You have no ${symbol}` : "Loading balance…", disabled: true };
    if (!raw) return { label: "Enter a valid amount", disabled: true };
    if (overBalance) return { label: `Not enough ${spendSymbol}`, disabled: true };
    if (customBad) return { label: "Check your slippage", disabled: true };
    if (swap.priceError) return { label: "Can't price this trade", disabled: true };
    if (!livePrice) return { label: "Getting the price…", disabled: true };
    if (!livePrice.balance.sufficient) return { label: "Not enough balance or gas", disabled: true };
    if (danger && !riskAccepted) return { label: "Accept the risk to continue", disabled: true };
    return { label: `${side === "buy" ? "Buy" : "Sell"} ${symbol}`, disabled: false };
  }, [busy, step, blocked, ready, authenticated, address, wallet.activeAddress, wallet.error, text, side, held, balances, symbol, raw, overBalance, spendSymbol, customBad, swap.priceError, livePrice, danger, riskAccepted]);

  const walletButton = wallet.activeAddress ? (
    <button
      type="button"
      className="rx-btn rx-btn--secondary rx-btn--s swap__wallet"
      onClick={() => requestShellAction("deposit")}
      title="Your RaptorX wallet on Base: deposit or withdraw"
    >
      <span className="rx-num">{shortAddress(wallet.activeAddress)}</span>
    </button>
  ) : null;

  const head = (
    <div className="swap__head">
      <span className="rx-eyebrow swap__title">Swap</span>
      <span className="swap__tools">
        {walletButton}
        <button
          type="button"
          className="rx-icon-btn rx-icon-btn--s"
          aria-label="Swap settings"
          aria-expanded={showSettings}
          aria-controls={`${id}-settings`}
          onClick={() => setShowSettings((v) => !v)}
        >
          <Settings2 className="size-[13px]" aria-hidden="true" />
        </button>
      </span>
    </div>
  );

  /* ---------- sent ---------- */
  if (step === "done" && swap.result) {
    const t = swap.trade;
    const pending = swap.result.status === "pending";
    return (
      <div className="swap">
        {head}
        <div className="rx-well swap__done" role="status">
          <span className={`swap__done-mark${pending ? " is-pending" : ""}`} aria-hidden="true">
            {pending ? <span className="rx-spin" /> : <Check className="size-5" />}
          </span>
          <b className="swap__done-title">
            {pending ? "Still confirming" : `${t?.side === "sell" ? "Sold" : "Bought"} ${t?.token.symbol ?? symbol}`}
          </b>
          {t && !pending ? (
            <p className="rx-small rx-num">
              {short(t.tokenAmount.amount)} {t.token.symbol} {t.side === "buy" ? "for" : "→"} {short(t.payAmount.amount)} {t.payToken.symbol}
              {t.valueUsd != null ? ` (${usd(t.valueUsd)})` : ""}
            </p>
          ) : (
            <p className="rx-small">Your trade was sent. It shows in your portfolio once Base confirms it.</p>
          )}
          {via && sold && t && !pending ? (
            <p className="rx-small rx-num">
              Paid with {short(sold.tokenAmount.amount)} {sold.token.symbol} (sold for {short(sold.payAmount.amount)} ETH)
            </p>
          ) : null}
          {t && t.pointsAwarded + (via ? (sold?.pointsAwarded ?? 0) : 0) > 0 ? (
            <span className="rx-badge rx-badge--gold">
              +{(t.pointsAwarded + (via ? (sold?.pointsAwarded ?? 0) : 0)).toLocaleString("en-US")} points
              {t.side === "sell" && t.pointsAwarded > calculateSwapPoints(t.valueUsd ?? 0)
                ? " (doubled: sold at 10%+ profit)"
                : ""}
            </span>
          ) : null}
          <span className="swap__links">
            <a className="swap__link" href={swap.result.explorerUrl} target="_blank" rel="noopener noreferrer">
              View on BaseScan
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
            <Link className="swap__link" href={hrefForOrders({ venue: "crypto", view: "history" })}>
              Trade history
            </Link>
          </span>
        </div>
        <button
          type="button"
          className="rx-btn rx-btn--primary rx-btn--l rx-btn--block"
          onClick={() => {
            setText("");
            swap.reset();
            void wallet.refreshBalances();
          }}
        >
          New trade
        </button>
      </div>
    );
  }

  const charged = livePrice ? priceFees.flatMap((p) => (p ? [p.fees.platform, p.fees.router] : [])).filter((f) => f != null) : [];
  const feeUsd = charged.length ? charged.reduce((sum, f) => sum + (f.valueUsd ?? 0), 0) : null;
  const spendUsd = raw && spendEntry?.priceUsd != null && spendDecimals != null ? Number(formatUnits(BigInt(raw), spendDecimals)) * spendEntry.priceUsd : null;
  const receiveUsd =
    livePrice == null
      ? null
      : side === "buy"
        ? livePrice.tokenPriceUsd == null
          ? null
          : Number(livePrice.buyAmount.amount) * livePrice.tokenPriceUsd
        : payEntry?.priceUsd == null
          ? null
          : Number(livePrice.buyAmount.amount) * payEntry.priceUsd;
  // Same value the confirm uses: USD spent on a buy, received on a sell.
  // paying with a held coin is a sale and a buy of about the same size: each earns its points
  const tradePoints = calculateSwapPoints((side === "buy" ? spendUsd : receiveUsd) ?? 0) * (via ? 2 : 1);
  const noGas = signedIn && !!address && balances?.native.amount.raw === "0";
  const errorText = swap.error?.message ?? (swap.priceError && raw ? swap.priceError.message : null) ?? (signedIn ? (wallet.error?.message ?? null) : null);

  /* ---------- the two tokens ---------- */
  const payPicker = (
    <div className="swap__pick" ref={payRef}>
      <button
        type="button"
        className="swap__tok"
        aria-haspopup="listbox"
        aria-expanded={payMenu}
        aria-label={`${side === "buy" ? "Pay with" : "Receive"} ${paySymbol} on Base, change`}
        disabled={busy}
        onClick={() => setPayMenu((v) => !v)}
      >
        <TokenMark className="swap__logo" symbol={paySymbol} logo={via ? coinLogo(via) : PAY_LOGO[pay]} />
        <span className="swap__tok-id">
          <b>
            {paySymbol}
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </b>
          <span>Base</span>
        </span>
      </button>
      {payMenu ? (
        <ul className="rx-raised swap__menu" role="listbox" aria-label={side === "buy" ? "Pay with" : "Receive"}>
          {(Object.keys(PAY_TOKENS) as PayTokenSymbol[]).map((p) => {
            const bal = p === "ETH" ? balances?.native : entryOf(PAY_TOKENS[p].address);
            const on = p === pay && !via;
            return (
              <li key={p} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`swap__menu-item${on ? " is-active" : ""}`}
                  onClick={() => {
                    setPayMenu(false);
                    if (on) return;
                    setPay(p);
                    setPayWith(null);
                    if (side === "buy") setText("");
                  }}
                >
                  <TokenMark className="swap__logo" symbol={p} logo={PAY_LOGO[p]} />
                  <span className="swap__tok-id">
                    <b>{p}</b>
                    <span>{PAY_TOKENS[p].name}</span>
                  </span>
                  {bal ? <span className="rx-num swap__menu-bal">{short(bal.amount.amount)}</span> : null}
                </button>
              </li>
            );
          })}
          {heldCoins.length ? (
            <li role="presentation" className="rx-eyebrow swap__menu-group">
              Your coins
            </li>
          ) : null}
          {heldCoins.map((t) => {
            const on = !!via && sameAddr(via.address, t.token.address);
            return (
              <li key={t.token.address} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`swap__menu-item${on ? " is-active" : ""}`}
                  title={`Pays by selling ${t.token.symbol} for ETH, then buying with it (two swaps)`}
                  onClick={() => {
                    setPayMenu(false);
                    if (on) return;
                    setPayWith(t.token);
                    setText("");
                  }}
                >
                  <TokenMark className="swap__logo" symbol={t.token.symbol} logo={coinLogo(t.token)} />
                  <span className="swap__tok-id">
                    <b>{t.token.symbol}</b>
                    <span>{t.token.name}</span>
                  </span>
                  <span className="rx-num swap__menu-bal">{short(t.amount.amount)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );

  const tokenInner = (
    <>
      <TokenMark className="swap__logo" symbol={address || symbolHint ? symbol : "?"} logo={logoUrl || held?.token.logoUrl || dexScreenerTokenImageUrl("base", address) || null} />
      <span className="swap__tok-id">
        <b>
          <span className="swap__sym">{address || symbolHint ? symbol : "Select token"}</span>
          {onChooseToken ? <ChevronDown className="size-3.5" aria-hidden="true" /> : null}
        </b>
        <span title={name ?? undefined}>{notOnBase ? "Not on Base" : address || blocked ? "Base" : name || "Base"}</span>
      </span>
    </>
  );
  const tokenBox = onChooseToken ? (
    <button type="button" className="swap__tok" disabled={busy} onClick={onChooseToken} aria-label={`Choose token${address ? `, now ${symbol}` : ""}`}>
      {tokenInner}
    </button>
  ) : (
    <div className="swap__tok">{tokenInner}</div>
  );

  return (
    <div className="swap" data-side={side}>
      {head}

      <div className="swap__settings" id={`${id}-settings`} hidden={!showSettings}>
        <div className="swap__settings-head">
          <span className="rx-label">Slippage</span>
          <span className="rx-num rx-small">{slippage == null ? `Auto (${pctOf(SLIPPAGE.defaultBps)})` : pctOf(slippage)}</span>
        </div>
        <div className="swap__slip" role="group" aria-label="Slippage">
          {[null, ...SLIPPAGE.presetsBps].map((b) => {
            const on = slippage === b && customSlippage === "";
            return (
              <button
                key={b ?? "auto"}
                type="button"
                disabled={busy}
                aria-pressed={on}
                className={`rx-chip${on ? " is-active" : ""}`}
                onClick={() => {
                  setSlippage(b);
                  setCustomSlippage("");
                }}
              >
                {b == null ? "Auto" : pctOf(b)}
              </button>
            );
          })}
          <label className={`rx-input swap__slip-custom${customBad ? " is-error" : ""}`}>
            <span className="sr-only">Custom slippage, percent</span>
            <input
              inputMode="decimal"
              autoComplete="off"
              placeholder="Custom"
              className="rx-num"
              value={customSlippage}
              disabled={busy}
              onChange={(e) => {
                const v = e.target.value.replace(",", ".");
                if (!/^\d{0,2}(\.\d{0,2})?$/.test(v)) return;
                setCustomSlippage(v);
                const bps = Math.round(Number(v) * 100);
                if (v === "") setSlippage(null);
                else if (bps >= SLIPPAGE.minBps && bps <= SLIPPAGE.maxBps) setSlippage(bps);
              }}
            />
            %
          </label>
        </div>
        {customBad ? (
          <span className="rx-help rx-help--error">
            Use {pctOf(SLIPPAGE.minBps)} to {pctOf(SLIPPAGE.maxBps)}.
          </span>
        ) : slippage != null && slippage > SLIPPAGE.warnAboveBps ? (
          <span className="rx-help swap__warn">High slippage: you could receive up to {pctOf(slippage)} less.</span>
        ) : (
          <span className="rx-help">The trade is cancelled if the price moves more than this.</span>
        )}
      </div>

      {signedIn && address ? (
        <PositionStrip token={address} heldRaw={balances ? (held?.amount.raw ?? "0") : null} priceUsd={held?.priceUsd ?? price?.tokenPriceUsd ?? null} />
      ) : null}

      <div className="swap__pair">
        <div className="rx-well swap__side">
          <span className="rx-eyebrow">From</span>
          {side === "buy" ? payPicker : tokenBox}
        </div>
        <button
          className="swap__flip"
          type="button"
          aria-label={side === "buy" ? `Sell ${symbol} instead` : `Buy ${symbol} instead`}
          title="Flip tokens"
          disabled={busy || !address}
          onClick={flip}
        >
          <IconFlip />
        </button>
        <div className="rx-well swap__side">
          <span className="rx-eyebrow">To</span>
          {side === "buy" ? tokenBox : payPicker}
        </div>
      </div>

      <div className="rx-well swap__send">
        <div className="swap__send-head">
          <label className="rx-eyebrow" htmlFor={`${id}-amount`}>
            You send
          </label>
          {signedIn && address ? (
            <span className="rx-pct">
              {[25, 50, 100].map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={pickedPct === p}
                  disabled={busy || !spendBalance || spendBalance.raw === "0"}
                  onClick={() => setFraction(p)}
                >
                  {p === 100 ? "Max" : `${p}%`}
                </button>
              ))}
            </span>
          ) : null}
        </div>
        <div className="swap__amount">
          <input
            id={`${id}-amount`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="0"
            className="rx-num"
            value={text}
            disabled={busy || !!blocked}
            onChange={(e) => {
              const v = e.target.value.replace(",", ".");
              if (/^\d*\.?\d*$/.test(v) && v.length <= 40) setText(v);
            }}
          />
          <span className="rx-badge rx-badge--neutral">{address || side === "buy" ? spendSymbol : "–"}</span>
        </div>
        <div className="swap__sub rx-small">
          <span className="rx-num">{raw ? (usd(spendUsd) ?? "–") : "$0.00"}</span>
          <span className="rx-num swap__bal">
            Balance{" "}
            <b>
              {spendBalance ? short(spendBalance.amount) : signedIn && address ? "…" : "0.00"} {spendSymbol}
            </b>
          </span>
        </div>
      </div>

      {/* owner, 2026-12-04: the Buy / Sell button sits right under "You send" (with the warnings it depends on and
          its messages); what you receive is detailed below it */}
      {livePrice && livePrice.risk.level !== "none" ? (
        <Alert tone={danger ? "down" : "warn"}>
          <b>{danger ? "High risk" : "Check before you trade"}</b>
          <ul>
            {livePrice.risk.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          {danger ? (
            <label className="swap__accept">
              <input type="checkbox" checked={riskAccepted} onChange={(e) => setRiskAccepted(e.target.checked)} />I understand I could lose
              everything I trade
            </label>
          ) : null}
        </Alert>
      ) : null}

      {blocked ? <Alert tone="muted">{blocked}</Alert> : null}
      {noGas ? <Alert tone="muted">Send ETH on Base to your RaptorX wallet to start trading. It also pays the network fee.</Alert> : null}

      <div className="swap__cta">
        <button
          type="button"
          className="rx-btn rx-btn--primary rx-btn--l"
          disabled={cta.disabled}
          aria-busy={busy || undefined}
          onClick={() => (cta.login ? logIn() : void swap.execute())}
        >
          {busy ? <span className="rx-spin" aria-hidden="true" /> : null}
          {cta.label}
        </button>
        <button
          type="button"
          className="rx-icon-btn swap__wallet-btn"
          aria-label="Wallet: deposit or withdraw"
          title="Deposit or withdraw"
          onClick={() => requestShellAction("deposit")}
        >
          <Wallet className="size-[18px]" aria-hidden="true" />
        </button>
      </div>

      <div className="swap__msg" aria-live="polite">
        {errorText ? <p className="rx-help rx-help--error">{errorText}</p> : null}
        {swap.error && swap.txHash ? (
          <a className="swap__link" href={explorerTxUrl(swap.txHash)} target="_blank" rel="noopener noreferrer">
            View the transaction
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ) : null}
        {ready && !authenticated ? (
          <p className="rx-help">You get a RaptorX wallet on Base automatically when you log in.</p>
        ) : null}
      </div>

      {raw && signedIn && address && (livePrice || swap.priceLoading) && !swap.priceError ? (
        <div className="rx-well swap__recv" aria-live="polite" aria-busy={!livePrice || undefined}>
          <span className="rx-eyebrow">You receive</span>
          {livePrice ? (
            <>
              <div className="swap__recv-amt">
                <b className="rx-num">≈ {short(livePrice.buyAmount.amount)}</b>
                <span className="rx-badge rx-badge--neutral">{receiveSymbol}</span>
              </div>
              {receiveUsd != null ? <span className="rx-num rx-small">{usd(receiveUsd)}</span> : null}
              <dl className="swap__facts">
                <div>
                  <dt>At least</dt>
                  <dd className="rx-num">
                    {short(livePrice.minBuyAmount.amount)} {receiveSymbol}
                  </dd>
                </div>
                <div>
                  <dt>Rate</dt>
                  <dd className="rx-num">
                    1 {spendSymbol} ≈ {short(livePrice.rate)} {receiveSymbol}
                  </dd>
                </div>
                {livePrice.priceImpactBps != null ? (
                  <div className={livePrice.priceImpactBps > 500 ? "is-warn" : undefined}>
                    <dt>Price impact</dt>
                    <dd className="rx-num">{pctOf(livePrice.priceImpactBps)}</dd>
                  </div>
                ) : null}
                {feeUsd != null ? (
                  <div>
                    <dt>Fee (included)</dt>
                    <dd className="rx-num">{usd(feeUsd)}</dd>
                  </div>
                ) : null}
                <div title={`Each buy or sell from $${SWAP_POINTS_MIN_USD} earns points by its size: bigger trades earn far more. Selling at ${PROFIT_MIN_RETURN_PCT}%+ profit doubles them.`}>
                  <dt>Points</dt>
                  <dd className="rx-num">
                    {tradePoints > 0 ? `≈ +${tradePoints.toLocaleString("en-US")}` : `From $${SWAP_POINTS_MIN_USD}`}
                    {side === "sell" && tradePoints > 0 ? ` (2× at ${PROFIT_MIN_RETURN_PCT}%+ profit)` : ""}
                    {via && tradePoints > 0 ? " (sale + buy)" : ""}
                  </dd>
                </div>
                {livePrice.fees.networkUsd != null ? (
                  <div>
                    <dt>Network fee</dt>
                    <dd className="rx-num">{usd(livePrice.fees.networkUsd)}</dd>
                  </div>
                ) : null}
                {livePrice.route ? (
                  <div>
                    <dt>Route</dt>
                    <dd title={livePrice.route.sources.map((s) => s.replace(/_/g, " ")).join(", ")}>
                      {livePrice.route.path.join(" → ")}
                    </dd>
                  </div>
                ) : null}
                {livePrice.approval.required ? (
                  <div>
                    <dt>Approval</dt>
                    <dd>Exact amount of {spendSymbol} only</dd>
                  </div>
                ) : null}
              </dl>
            </>
          ) : (
            <span className="rx-skel swap__recv-skel" />
          )}
        </div>
      ) : null}
    </div>
  );
}
