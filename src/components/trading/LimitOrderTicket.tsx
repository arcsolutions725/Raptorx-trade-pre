"use client";

/**
 * Limit ticket for one Base token. Market swaps stay on BuySellPanel.
 * Uses the same swap card styles: chips, wells, gold actions.
 */
import { useEffect, useMemo, useState } from "react";
import { usePrivy, useSendTransaction, useSigners, useSignTypedData, useWallets } from "@privy-io/react-auth";
import { getAccessToken } from "@privy-io/react-auth";
import { encodeFunctionData, formatUnits, parseUnits } from "viem";
import { useTradingWallet } from "@/hooks/trading/useTradingWallet";
import { BASE_CHAIN_ID, type Address } from "@/lib/contracts/trading";
import { capFromUnit, capTicketValue, expiryMs, formatDisplayPrice, minOutputRaw, parsePositiveDecimal, priceEligible, quoteDecimals, quotePriceFromUsd, usdPriceFromQuote, type CapUnit, type LimitMode, type LimitQuoteSymbol, type LimitSide } from "@/lib/limitOrders/math";
import { LIMIT_ORDER_EXECUTOR, limitOrderTypedDataForSigning } from "@/lib/limitOrders/typedData";
import { NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS } from "@/lib/contracts/trading";

const GAS_RESERVE_WEI = parseUnits("0.0002", 18);
const QUOTE_CHIPS: LimitQuoteSymbol[] = ["ETH", "USDC", "WETH"];
import { showSuccessNotification } from "@/components/ui/notification";
import { showTradeCard } from "@/lib/tradeCard";
import { shortAddress, tokenLogo } from "./tradeUi";

type Expiry = "1h" | "24h" | "7d" | "30d";

interface Level {
  id: string;
  target: string;
  amount: string;
  expiry: Expiry;
  capUnit: CapUnit;
}

interface Preview {
  priceOrders: boolean;
  capOrders: boolean;
  reasons: string[];
  recovery: string | null;
  feeBps: number;
  executor: string;
  snapshot: {
    tokenSymbol: string | null;
    tokenDecimals: number | null;
    priceQuote: number | null;
    priceUsd: number | null;
    circulatingMarketCap: number | null;
    circulatingSupply: number | null;
    quoteUsd: number | null;
    valuation: string;
  };
}

interface OpenOrder {
  id: string;
  tokenAddress: string;
  tokenSymbol: string;
  side: string;
  mode: string;
  quoteSymbol: string;
  target: string;
  priceGuard: string;
  status: string;
  statusReason: string | null;
  lastCheckNote: string | null;
  expiryAt: string;
  remainingMs: number;
  inputRaw: string;
  fillTxHash: string | null;
  fillTokenRaw: string | null;
  fillQuoteRaw: string | null;
  fillFeeRaw: string | null;
  fillGasWei: string | null;
  fillAvgPrice: string | null;
  filledAt: string | null;
  tokenDecimals: number | null;
  cancelRequested: boolean;
}

export function LimitOrderTicket({
  address,
  symbol,
  logoUrl,
}: {
  address: string | null;
  symbol: string | null;
  logoUrl?: string | null;
}) {
  const { ready, authenticated, login } = usePrivy();
  const { wallets } = useWallets();
  const { addSigners } = useSigners();
  const { sendTransaction } = useSendTransaction();
  const { signTypedData } = useSignTypedData();
  const wallet = useTradingWallet({ token: address, enabled: !!address });
  const [wrapAmount, setWrapAmount] = useState("");
  const seenStatus = useState(() => new Map<string, string>())[0];
  const [side, setSide] = useState<LimitSide>("buy");
  const [mode, setMode] = useState<LimitMode>("price");
  const [quote, setQuote] = useState<LimitQuoteSymbol>("USDC");
  const [levels, setLevels] = useState<Level[]>([{ id: "1", target: "", amount: "", expiry: "24h", capUnit: "M" }]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [orders, setOrders] = useState<OpenOrder[]>([]);
  const [review, setReview] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [book, setBook] = useState<"open" | "history">("open");
  const [scope, setScope] = useState<"token" | "wallet">("token");
  const [sideFilter, setSideFilter] = useState<"all" | "buy" | "sell">("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [quoteUsdBySymbol, setQuoteUsdBySymbol] = useState<{ USDC: number | null; WETH: number | null; ETH: number | null }>({ USDC: null, WETH: null, ETH: null });

  const tokenDecimals = preview?.snapshot.tokenDecimals ?? null;
  const quoteUnitDecimals = quoteDecimals(quote);
  const label = symbol || preview?.snapshot.tokenSymbol || "Token";

  useEffect(() => {
    if (!address || !authenticated) return;
    let cancelled = false;
    void api<Preview>("GET", `/api/limit-orders/preview?token=${address}&quote=${quote}&mode=${mode}`)
      .then((data) => {
        if (!cancelled) {
          setPreview(data);
          setQuoteUsdBySymbol((prev) => ({ ...prev, [quote]: data.snapshot.quoteUsd }));
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    for (const otherQuote of QUOTE_CHIPS) {
      if (otherQuote === quote) continue;
      void api<Preview>("GET", `/api/limit-orders/preview?token=${address}&quote=${otherQuote}&mode=price`)
        .then((data) => {
          if (!cancelled) setQuoteUsdBySymbol((prev) => ({ ...prev, [otherQuote]: data.snapshot.quoteUsd }));
        })
        .catch(() => undefined);
    }
    const loadOrders = () => {
      const params = new URLSearchParams();
      if (scope === "token" && address) params.set("token", address);
      if (sideFilter !== "all") params.set("side", sideFilter);
      if (book === "history") params.set("history", "1");
      return api<{ orders: OpenOrder[] }>("GET", `/api/limit-orders?${params.toString()}`)
        .then((data) => {
          if (cancelled) return;
          const visible = book === "open" ? data.orders.filter((order) => !["FILLED", "EXPIRED", "CANCELLED", "FAILED"].includes(order.status)) : data.orders;
          for (const order of data.orders) {
            const prev = seenStatus.get(order.id);
            if (prev && prev !== order.status && ["FILLED", "PAUSED", "EXPIRED", "CANCELLED", "FAILED"].includes(order.status)) {
              showSuccessNotification(`Limit order ${order.status.toLowerCase()}`, order.lastCheckNote || `${order.side} ${order.target}`, { position: "top-right" });
              if (order.status === "FILLED") void wallet.refreshBalances();
            }
            seenStatus.set(order.id, order.status);
          }
          setOrders(visible);
        })
        .catch(() => undefined);
    };
    void loadOrders();
    const timer = window.setInterval(() => void loadOrders(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [address, authenticated, quote, mode, book, scope, sideFilter]);

  const blocked = !address
    ? "Pick a Base token to place a limit order."
    : preview && mode === "price" && !preview.priceOrders
      ? preview.reasons[0]
      : preview && mode === "cap" && !preview.capOrders
        ? preview.reasons[0]
        : null;

  const rows = useMemo(() => {
    return levels.map((level) => reviewLevel(level, { side, mode, quote, tokenDecimals, quoteDecimals: quoteUnitDecimals, preview }));
  }, [levels, side, mode, quote, tokenDecimals, quoteUnitDecimals, preview]);

  const combinedInput = rows.reduce((sum, row) => sum + (row.ok && row.inputRaw ? Number(formatUnits(BigInt(row.inputRaw), side === "buy" ? quoteUnitDecimals : tokenDecimals ?? 18)) : 0), 0);
  const combinedUsd = preview?.snapshot.quoteUsd && preview.snapshot.priceUsd
    ? side === "buy"
      ? combinedInput * preview.snapshot.quoteUsd
      : combinedInput * preview.snapshot.priceUsd
    : null;

  const embedded = wallets.find((item) => item.address?.toLowerCase() === wallet.activeAddress?.toLowerCase());
  const embeddedWallet = !!embedded && String(embedded.walletClientType || "").startsWith("privy");
  const canReview = !!address && !blocked && rows.every((row) => row.ok) && !!wallet.activeAddress && embeddedWallet;
  const spendBalance = side === "buy"
    ? quote === "ETH"
      ? wallet.balances?.native.amount ?? null
      : wallet.balances?.tokens.find((item) => item.token.address.toLowerCase() === quoteAddressOf(quote).toLowerCase())?.amount ?? null
    : wallet.balances?.tokens.find((item) => item.token.address.toLowerCase() === address?.toLowerCase())?.amount ?? null;

  async function place() {
    if (!address || !wallet.activeAddress || !confirmed) return;
    setBusy(true);
    setError(null);
    try {
      const account = wallet.activeAddress as Address;
      const signerId = process.env.NEXT_PUBLIC_PRIVY_LIMIT_SIGNER_ID;
      if (!signerId) throw new Error("Limit fills are not configured yet.");
      const policyId = process.env.NEXT_PUBLIC_PRIVY_LIMIT_POLICY_ID;
      try {
        await addSigners({ address: account, signers: [{ signerId, policyIds: policyId ? [policyId] : [] }] });
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        if (!/already|exist|duplicate/i.test(message)) throw err;
      }
      const signed = [];
      const feeCeilingBps = String(preview?.feeBps ?? 0);
      for (let i = 0; i < levels.length; i++) {
        const row = rows[i];
        if (!row.ok || !row.inputRaw || !row.guard || !row.minOutRaw || !row.target) throw new Error("Review each level again.");
        const expiryUnix = String(Math.floor((Date.now() + expiryMs(levels[i].expiry)) / 1000));
        const nonce = String(Date.now() + i + 1);
        const typed = limitOrderTypedDataForSigning({
          wallet: account,
          chainId: BASE_CHAIN_ID,
          token: address as Address,
          quote: quoteAddressOf(quote),
          side,
          mode,
          inputRaw: row.inputRaw,
          target: row.target,
          priceGuard: row.guard,
          minOutRaw: row.minOutRaw,
          recipient: account,
          feeCeilingBps,
          executor: preview?.executor || LIMIT_ORDER_EXECUTOR,
          expiry: expiryUnix,
          nonce,
        });
        const { signature } = await signTypedData(
          {
            domain: typed.domain,
            types: typed.types as unknown as Record<string, { name: string; type: string }[]>,
            primaryType: typed.primaryType,
            message: typed.message,
          },
          { address: account, uiOptions: { showWalletUIs: false } },
        );
        signed.push({
          side,
          mode,
          quote,
          inputRaw: row.inputRaw,
          target: row.target,
          priceGuard: row.guard,
          minOutRaw: row.minOutRaw,
          recipient: account,
          feeCeilingBps,
          executor: preview?.executor || LIMIT_ORDER_EXECUTOR,
          expiry: levels[i].expiry,
          expiryUnix,
          nonce,
          signature,
        });
      }
      const created = await api<{ orders: OpenOrder[]; failed?: { index: number; error: string }[] }>("POST", "/api/limit-orders", {
        tokenAddress: address,
        idempotencyKey: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        levels: signed,
      });
      setOrders((prev) => [...created.orders, ...prev]);
      setReview(false);
      setConfirmed(false);
      const failed = created.failed ?? [];
      const opened = created.orders.length;
      if (opened > 0) {
        const sameExpiry = levels.every((level) => level.expiry === levels[0]?.expiry);
        const target =
          opened === 1 && rows[0]?.ok
            ? `${mode === "cap" ? "Market cap" : "Price"} · ${rows[0].targetLabel} · ${quote}`
            : `${opened} levels · ${quote}`;
        showTradeCard({
          side,
          usd: combinedUsd ?? 0,
          sym: label,
          address,
          logo: address ? tokenLogo({ address: address as Address, logoUrl: logoUrl ?? null }) : logoUrl,
          filled: false,
          limit: true,
          target,
          expiry: sameExpiry ? levels[0]?.expiry : undefined,
          levels: opened,
        });
      }
      setNotice(failed.length ? failed.map((item) => `Level ${item.index + 1}: ${item.error}`).join(" ") : null);
      void wallet.refreshBalances();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not place the order.");
    } finally {
      setBusy(false);
    }
  }

  async function cancel(id: string) {
    setBusy(true);
    setError(null);
    try {
      const updated = await api<OpenOrder>("POST", `/api/limit-orders/${id}/cancel`);
      setOrders((prev) => prev.map((order) => (order.id === id ? { ...order, ...updated } : order)));
      return updated.status === "CANCELLED";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel the order.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function cancelAll() {
    setBusy(true);
    setError(null);
    try {
      await api<{ cancelled: number }>("DELETE", `/api/limit-orders${scope === "token" && address ? `?token=${address}` : ""}`);
      const params = new URLSearchParams();
      if (scope === "token" && address) params.set("token", address);
      const data = await api<{ orders: OpenOrder[] }>("GET", `/api/limit-orders?${params.toString()}`);
      setOrders(data.orders.filter((order) => !["FILLED", "EXPIRED", "CANCELLED", "FAILED"].includes(order.status)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel the orders.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="swap" data-side={side}>
      <div className="swap__head">
        <span className="rx-eyebrow swap__title">Limit</span>
        <span className="swap__tools">
          {wallet.activeAddress ? <span className="rx-num rx-small">{shortAddress(wallet.activeAddress)}</span> : null}
          <span className="rx-badge rx-badge--neutral">Base</span>
        </span>
      </div>

      {address ? <p className="rx-small rx-num">{address}</p> : null}

      <div className="swap__slip" role="group" aria-label="Buy or sell">
        {(["buy", "sell"] as const).map((value) => (
          <button key={value} type="button" className={`rx-chip${side === value ? " is-active" : ""}`} aria-pressed={side === value} onClick={() => setSide(value)}>
            {value === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>
      <div className="swap__slip" role="group" aria-label="Price or market cap">
        {(["price", "cap"] as const).map((value) => (
          <button key={value} type="button" className={`rx-chip${mode === value ? " is-active" : ""}`} aria-pressed={mode === value} onClick={() => {
            if (value === mode) return;
            setMode(value);
            setReview(false);
            setConfirmed(false);
            setLevels((prev) => prev.map((item) => ({ ...item, target: "" })));
          }}>
            {value === "price" ? "Price" : "Market cap"}
          </button>
        ))}
      </div>
      <div className="swap__slip" role="group" aria-label="Quote asset">
        {QUOTE_CHIPS.map((value) => (
          <button key={value} type="button" className={`rx-chip${quote === value ? " is-active" : ""}`} aria-pressed={quote === value} onClick={() => setQuote(value)}>
            {value}
          </button>
        ))}
      </div>

      <p className="rx-help">
        {mode === "price"
          ? `Current price ${preview?.snapshot.priceUsd != null ? `${formatDisplayPrice(preview.snapshot.priceUsd)} USDC` : "…"}.`
          : `Circulating cap ${preview?.snapshot.circulatingMarketCap != null ? `$${Math.round(preview.snapshot.circulatingMarketCap).toLocaleString("en-US")}` : "unavailable"}.`}
        {" "}A chart touching the target does not guarantee a fill.
      </p>

      {levels.map((level, index) => (
        <div className="rx-well swap__send" key={level.id}>
          <div className="swap__send-head">
            <span className="rx-eyebrow">Level {index + 1}</span>
            <span className="swap__tools">
              <button
                type="button"
                className="rx-chip"
                onClick={() =>
                  setLevels((prev) => {
                    if (prev.length >= 8) return prev;
                    const copy = { ...level, id: String(Date.now()) };
                    const next = [...prev];
                    next.splice(index + 1, 0, copy);
                    return next;
                  })
                }
              >
                Duplicate
              </button>
              {levels.length > 1 ? (
                <button type="button" className="rx-chip" onClick={() => setLevels((prev) => prev.filter((item) => item.id !== level.id))}>
                  Remove
                </button>
              ) : null}
            </span>
          </div>
          <label className="rx-small" htmlFor={`limit-target-${level.id}`}>
            {mode === "cap" ? `Target cap in ${level.capUnit === "B" ? "Billion" : "Million"} USD` : "Target price in USDC"}
          </label>
          {mode === "cap" ? (
            <div className="swap__slip swap__cap-unit" role="group" aria-label="Cap unit">
              {([
                ["M", "Million USD"],
                ["B", "Billion USD"],
              ] as const).map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  className={`rx-chip${level.capUnit === value ? " is-active" : ""}`}
                  aria-pressed={level.capUnit === value}
                  onClick={() => setLevels((prev) => prev.map((item) => (item.id === level.id ? { ...item, capUnit: value } : item)))}
                >
                  {text}
                </button>
              ))}
            </div>
          ) : null}
          <input
            id={`limit-target-${level.id}`}
            className="rx-num"
            inputMode="decimal"
            value={level.target}
            placeholder={mode === "cap" ? (level.capUnit === "B" ? "1" : "50") : "0.41"}
            onChange={(e) => setLevels((prev) => prev.map((item) => (item.id === level.id ? { ...item, target: e.target.value } : item)))}
          />
          {mode === "cap" && capFromUnit(level.target, level.capUnit) != null ? (
            <p className="rx-help">${capFromUnit(level.target, level.capUnit)!.toLocaleString("en-US")} market cap</p>
          ) : null}
          <label className="rx-small" htmlFor={`limit-amount-${level.id}`}>
            {side === "buy" ? `Spend ${quote}` : `Sell ${label}`}
          </label>
          <input
            id={`limit-amount-${level.id}`}
            className="rx-num"
            inputMode="decimal"
            value={level.amount}
            placeholder="0"
            onChange={(e) => setLevels((prev) => prev.map((item) => (item.id === level.id ? { ...item, amount: e.target.value } : item)))}
          />
          {spendBalance ? (
            <span className="rx-pct">
              {[25, 50, 100].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => {
                    const held = BigInt(spendBalance.raw);
                    const spendable = side === "buy" && quote === "ETH" && held > GAS_RESERVE_WEI ? held - GAS_RESERVE_WEI : held;
                    const raw = (spendable * BigInt(pct)) / BigInt(100);
                    const text = formatUnits(raw, spendBalance.decimals);
                    setLevels((prev) => prev.map((item) => (item.id === level.id ? { ...item, amount: text } : item)));
                  }}
                >
                  {pct === 100 ? "Max" : `${pct}%`}
                </button>
              ))}
            </span>
          ) : null}
          <div className="swap__slip swap__expiry" role="group" aria-label="Expiry">
            {(["1h", "24h", "7d", "30d"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={`rx-chip${level.expiry === value ? " is-active" : ""}`}
                aria-pressed={level.expiry === value}
                onClick={() => setLevels((prev) => prev.map((item) => (item.id === level.id ? { ...item, expiry: value } : item)))}
              >
                {value}
              </button>
            ))}
          </div>
          {rows[index]?.note ? <p className="rx-help">{rows[index].note}</p> : null}
        </div>
      ))}

      <div className="swap__slip">
        <button
          type="button"
          className="rx-chip"
          onClick={() =>
            setLevels((prev) => [...prev, { id: String(Date.now()), target: prev[prev.length - 1]?.target ?? "", amount: prev[prev.length - 1]?.amount ?? "", expiry: prev[prev.length - 1]?.expiry ?? "24h", capUnit: prev[prev.length - 1]?.capUnit ?? "M" }])
          }
        >
          Add level
        </button>
      </div>

      <p className="rx-help">
        Combined input {combinedInput ? `${combinedInput} ${side === "buy" ? quote : label}` : "—"}.
        {combinedUsd != null ? ` About $${combinedUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}.` : ""}
      </p>
      {orders.filter((order) => ["OPEN", "CHECKING", "PAUSED"].includes(order.status)).length ? (
        <p className="rx-help">
          Open targets: {orders.filter((order) => ["OPEN", "CHECKING", "PAUSED"].includes(order.status)).map((order) => `${order.side} ${orderTargetLabel(order, quoteUsdBySymbol)}`).join(" · ")}
        </p>
      ) : null}

      {blocked ? <p className="rx-help rx-help--error">{blocked}{preview?.recovery ? ` ${preview.recovery}` : ""}</p> : null}
      {authenticated && wallet.activeAddress && !embeddedWallet ? (
        <p className="rx-help rx-help--error">Limit orders need the RaptorX embedded wallet. This wallet can still use Market.</p>
      ) : null}
      {quote === "WETH" ? (
        <div className="rx-well swap__send">
          <span className="rx-eyebrow">Wrap ETH to WETH</span>
          <input className="rx-num" inputMode="decimal" value={wrapAmount} placeholder="0" onChange={(e) => setWrapAmount(e.target.value)} />
          <button
            type="button"
            className="rx-chip"
            disabled={busy || !wallet.activeAddress}
            onClick={() => {
              void (async () => {
                try {
                  const value = parseUnits(wrapAmount || "0", 18);
                  if (value <= BigInt(0) || !wallet.activeAddress) return;
                  setBusy(true);
                  await sendTransaction(
                    { to: WETH_BASE_ADDRESS, data: encodeFunctionData({ abi: [{ type: "function", name: "deposit", stateMutability: "payable", inputs: [], outputs: [] }], functionName: "deposit" }), value, chainId: BASE_CHAIN_ID },
                    { address: wallet.activeAddress },
                  );
                  setNotice("ETH wrapped to WETH.");
                  void wallet.refreshBalances();
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Could not wrap ETH.");
                } finally {
                  setBusy(false);
                }
              })();
            }}
          >
            Wrap
          </button>
        </div>
      ) : null}

      {review ? (
        <div className="rx-well swap__recv">
          <span className="rx-eyebrow swap__review-title">Review</span>
          {rows.map((row, index) => (
            <ul className="swap__review-list" key={levels[index].id}>
              {levels.length > 1 ? <li>Level {index + 1}</li> : null}
              <li>{side === "buy" ? "Buy" : "Sell"} {row.amountLabel}</li>
              <li>Target {row.targetLabel}</li>
              <li>Guard {row.guard ? `${formatDisplayPrice(row.guard)} ${quote}` : "—"}</li>
              <li>At least {row.minLabel}</li>
              {row.usdLabel ? <li>{row.usdLabel}</li> : null}
              <li>Approval is the exact {side === "buy" ? quote : label} amount if needed</li>
              <li>Expires in {levels[index].expiry} ({Intl.DateTimeFormat().resolvedOptions().timeZone})</li>
              <li>Cancel stops new fills and costs no extra fee</li>
              {row.immediate ? <li>This level can fill immediately</li> : null}
            </ul>
          ))}
          <ul className="swap__review-list">
            <li>Combined reserved input {formatDisplayPrice(combinedInput)} {side === "buy" ? quote : label}</li>
          </ul>
          <label className="swap__accept">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            I reviewed these limits and want to sign each level.
          </label>
        </div>
      ) : null}

      <div className="swap__cta">
        <button
          type="button"
          className="rx-btn rx-btn--primary rx-btn--l"
          disabled={busy || (!review && !canReview) || (review && !confirmed)}
          onClick={() => {
            if (!authenticated) {
              login();
              return;
            }
            if (!review) {
              setReview(true);
              return;
            }
            void place();
          }}
        >
          {!ready || !authenticated ? "Log in" : review ? "Sign orders" : "Review orders"}
        </button>
      </div>

      {error ? <p className="rx-help rx-help--error">{error}</p> : null}
      {notice ? <p className="rx-help">{notice}</p> : null}

      <div className="rx-well swap__recv">
        <span className="rx-eyebrow">Orders</span>
        <div className="swap__slip">
          {(["open", "history"] as const).map((value) => (
            <button key={value} type="button" className={`rx-chip${book === value ? " is-active" : ""}`} onClick={() => setBook(value)}>
              {value === "open" ? "Open" : "History"}
            </button>
          ))}
          {(["token", "wallet"] as const).map((value) => (
            <button key={value} type="button" className={`rx-chip${scope === value ? " is-active" : ""}`} onClick={() => setScope(value)}>
              {value === "token" ? "This token" : "Wallet"}
            </button>
          ))}
          {(["all", "buy", "sell"] as const).map((value) => (
            <button key={value} type="button" className={`rx-chip${sideFilter === value ? " is-active" : ""}`} onClick={() => setSideFilter(value)}>
              {value === "all" ? "All sides" : value === "buy" ? "Buys" : "Sells"}
            </button>
          ))}
        </div>
        {book === "open" ? (
          <button type="button" className="rx-chip" disabled={busy} onClick={() => void cancelAll()}>
            Cancel all
          </button>
        ) : null}
        {orders.length ? orders.map((order) => (
          <div key={order.id} className="swap__facts swap__limit-order">
            <div>
              <dt>
                {order.tokenSymbol} {order.side === "sell" ? "Sell" : "Buy"} · {order.mode === "cap" ? "Market cap" : "Price"} · {orderTargetLabel(order, quoteUsdBySymbol)}
              </dt>
              <dd>
                <span>
                  {order.cancelRequested ? "Cancel pending" : order.status}
                  {` · ${remainingLabel(order.remainingMs)} left`}
                  {fillLabel(order)}
                </span>
                {order.lastCheckNote ? <span className="swap__limit-note">{order.lastCheckNote}</span> : null}
                {order.statusReason && order.statusReason !== order.lastCheckNote ? <span className="swap__limit-note">{order.statusReason}</span> : null}
              </dd>
            </div>
            {order.status === "FILLED" ? (
              <button type="button" className="rx-chip" onClick={() => setExpanded((cur) => (cur === order.id ? null : order.id))}>
                {expanded === order.id ? "Hide fill" : "Fill details"}
              </button>
            ) : null}
            {expanded === order.id ? (
              <p className="rx-small">
                Average price {fillAvgUsd(order, quoteUsdBySymbol)}. Fee {order.fillFeeRaw || "0"}. Gas {order.fillGasWei ? `${formatUnits(BigInt(order.fillGasWei), 18)} ETH` : "—"}.
                {order.filledAt ? ` Filled ${new Date(order.filledAt).toLocaleString()}.` : ""}
              </p>
            ) : null}
            {order.fillTxHash ? (
              <a className="swap__link" href={`https://basescan.org/tx/${order.fillTxHash}`} target="_blank" rel="noopener noreferrer">
                BaseScan
              </a>
            ) : null}
            {order.status === "OPEN" || order.status === "PAUSED" || order.status === "CHECKING" ? (
              <>
                <button type="button" className="rx-chip" disabled={busy} onClick={() => void cancel(order.id)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="rx-chip"
                  disabled={busy}
                  onClick={() => {
                    void api<{ replaced: OpenOrder }>("POST", `/api/limit-orders/${order.id}/replace`).then((data) => {
                      const replaced = data.replaced;
                      const decimals = replaced.side === "buy" ? quoteDecimals(replaced.quoteSymbol) : replaced.tokenDecimals;
                      setSide(replaced.side === "sell" ? "sell" : "buy");
                      setMode(replaced.mode === "cap" ? "cap" : "price");
                      setQuote(replaced.quoteSymbol === "ETH" || replaced.quoteSymbol === "WETH" ? replaced.quoteSymbol : "USDC");
                      const capTicket = replaced.mode === "cap" ? capTicketValue(Number(replaced.target)) : null;
                      setLevels([{
                        id: String(Date.now()),
                        target: capTicket ? capTicket.amount : orderUsdPrice(replaced, quoteUsdBySymbol) ?? replaced.target,
                        amount: decimals != null ? formatUnits(BigInt(replaced.inputRaw), decimals) : "",
                        expiry: "24h",
                        capUnit: capTicket?.unit ?? "M",
                      }]);
                      setReview(false);
                      setConfirmed(false);
                      setNotice("Previous order cancelled. Review the replacement before signing.");
                    }).catch((err: Error) => setError(err.message));
                  }}
                >
                  Replace
                </button>
              </>
            ) : null}
          </div>
        )) : <p className="rx-help">{book === "open" ? "No open orders." : "No history yet."}</p>}
      </div>
    </div>
  );
}

function reviewLevel(
  level: Level,
  ctx: {
    side: LimitSide;
    mode: LimitMode;
    quote: LimitQuoteSymbol;
    tokenDecimals: number | null;
    quoteDecimals: number;
    preview: Preview | null;
  },
) {
  const fail = (note: string) => ({ ok: false as const, note, inputRaw: null, guard: null, minOutRaw: null, target: null, targetLabel: "", amountLabel: "", minLabel: "", usdLabel: "", immediate: false });
  if (ctx.tokenDecimals == null || !ctx.preview) return fail("Waiting for token details.");
  const priceTarget = ctx.mode === "price" ? parsePositiveDecimal(level.target) : null;
  const targetNum = ctx.mode === "cap" ? capFromUnit(level.target, level.capUnit) : Number(priceTarget);
  if (targetNum == null || !Number.isFinite(targetNum) || targetNum <= 0) return fail(ctx.mode === "cap" ? `Enter a cap such as ${level.capUnit === "B" ? "1" : "50"}.` : "Enter a price.");
  const quoteUsd = ctx.preview.snapshot.quoteUsd;
  let guard: string | null = null;
  if (ctx.mode === "price") {
    if (ctx.quote === "USDC") guard = priceTarget;
    else if (quoteUsd && priceTarget) guard = quotePriceFromUsd(priceTarget, quoteUsd);
    else return fail(ctx.quote === "ETH" ? "Waiting for the ETH price." : "Waiting for the WETH price.");
  } else if (ctx.preview.snapshot.circulatingSupply && quoteUsd) {
    const price = targetNum / (ctx.preview.snapshot.circulatingSupply * quoteUsd);
    guard = Number.isFinite(price) && price > 0 ? price.toFixed(18).replace(/\.?0+$/, "") : null;
  }
  if (!guard) return fail(ctx.mode === "cap" ? "Circulating supply is required for a cap order." : "Enter a price.");
  let inputRaw: bigint;
  try {
    inputRaw = parseUnits(level.amount || "0", ctx.side === "buy" ? ctx.quoteDecimals : ctx.tokenDecimals);
  } catch {
    return fail("Enter an amount.");
  }
  if (inputRaw <= BigInt(0)) return fail("Enter an amount.");
  const minOut = minOutputRaw(
    inputRaw,
    ctx.side === "buy" ? ctx.quoteDecimals : ctx.tokenDecimals,
    ctx.side === "buy" ? ctx.tokenDecimals : ctx.quoteDecimals,
    guard,
    ctx.side,
  );
  const unitUsd = ctx.preview.snapshot.priceUsd;
  const usdLabel =
    ctx.side === "buy" && quoteUsd
      ? `About $${(Number(level.amount) * quoteUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
      : ctx.side === "sell" && unitUsd
        ? `About $${(Number(level.amount) * unitUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}`
        : "";
  const impliedUsd = quoteUsd ? usdPriceFromQuote(guard, quoteUsd) : null;
  const targetLabel = ctx.mode === "price" ? `${priceTarget} USDC` : `$${Math.round(targetNum).toLocaleString("en-US")}`;
  const distance =
    ctx.mode === "price" && unitUsd
      ? `${(((targetNum - unitUsd) / unitUsd) * 100).toFixed(2)}% from the current price · ${formatDisplayPrice(priceTarget ?? targetNum)} USDC${ctx.quote !== "USDC" ? ` · signed ${formatDisplayPrice(guard)} ${ctx.quote}` : ""}`
      : `Implied price ${formatDisplayPrice(impliedUsd ?? guard)} USDC${ctx.mode === "cap" && ctx.preview.snapshot.circulatingSupply ? ` at ${Math.round(ctx.preview.snapshot.circulatingSupply).toLocaleString("en-US")} circulating tokens` : ""}`;
  return {
    ok: true as const,
    note: `${distance}${usdLabel ? ` · ${usdLabel}` : ""}`,
    inputRaw: inputRaw.toString(),
    guard,
    minOutRaw: minOut.toString(),
    target: ctx.mode === "cap" ? String(targetNum) : guard,
    targetLabel,
    amountLabel: `${level.amount} ${ctx.side === "buy" ? ctx.quote : "tokens"}`,
    minLabel: `${formatDisplayPrice(formatUnits(minOut, ctx.side === "buy" ? ctx.tokenDecimals : ctx.quoteDecimals))} ${ctx.side === "buy" ? "tokens" : ctx.quote}`,
    usdLabel,
    immediate:
      ctx.mode === "price" && unitUsd != null && priceTarget
        ? priceEligible(ctx.side, String(unitUsd), priceTarget)
        : ctx.mode === "cap" && ctx.preview.snapshot.circulatingMarketCap != null
          ? ctx.side === "buy"
            ? ctx.preview.snapshot.circulatingMarketCap <= targetNum
            : ctx.preview.snapshot.circulatingMarketCap >= targetNum
          : false,
  };
}

function quoteAddressOf(quote: LimitQuoteSymbol): Address {
  if (quote === "ETH") return NATIVE_ETH_ADDRESS;
  if (quote === "WETH") return WETH_BASE_ADDRESS;
  return USDC_BASE_ADDRESS;
}

function quoteUsdFor(symbol: string, quoteUsdBySymbol: { USDC: number | null; WETH: number | null; ETH: number | null }): number | null {
  if (symbol === "ETH") return quoteUsdBySymbol.ETH ?? quoteUsdBySymbol.WETH;
  if (symbol === "WETH") return quoteUsdBySymbol.WETH;
  return quoteUsdBySymbol.USDC;
}

function orderUsdPrice(order: Pick<OpenOrder, "mode" | "priceGuard" | "quoteSymbol" | "target">, quoteUsdBySymbol: { USDC: number | null; WETH: number | null; ETH: number | null }): string | null {
  if (order.mode === "cap") return order.target;
  if (order.quoteSymbol === "USDC") return order.priceGuard;
  const quoteUsd = quoteUsdFor(order.quoteSymbol, quoteUsdBySymbol);
  if (!quoteUsd) return null;
  return usdPriceFromQuote(order.priceGuard, quoteUsd);
}

function orderTargetLabel(order: OpenOrder, quoteUsdBySymbol: { USDC: number | null; WETH: number | null; ETH: number | null }): string {
  if (order.mode === "cap") return `$${Math.round(Number(order.target)).toLocaleString("en-US")} · ${order.quoteSymbol}`;
  const usd = orderUsdPrice(order, quoteUsdBySymbol);
  return usd ? `${formatDisplayPrice(usd)} USDC · ${order.quoteSymbol}` : `${formatDisplayPrice(order.priceGuard)} ${order.quoteSymbol}`;
}

function fillAvgUsd(order: OpenOrder, quoteUsdBySymbol: { USDC: number | null; WETH: number | null; ETH: number | null }): string {
  if (!order.fillAvgPrice) return "—";
  if (order.quoteSymbol === "USDC") return `${formatDisplayPrice(order.fillAvgPrice)} USDC`;
  const quoteUsd = quoteUsdFor(order.quoteSymbol, quoteUsdBySymbol);
  const usd = quoteUsd ? usdPriceFromQuote(order.fillAvgPrice, quoteUsd) : null;
  return usd ? `${formatDisplayPrice(usd)} USDC` : `${formatDisplayPrice(order.fillAvgPrice)} ${order.quoteSymbol}`;
}

function fillLabel(order: OpenOrder): string {
  if (!order.fillTokenRaw || !order.fillQuoteRaw) return "";
  const tokenDecimals = order.tokenDecimals;
  const decimals = quoteDecimals(order.quoteSymbol);
  const token = tokenDecimals != null ? formatUnits(BigInt(order.fillTokenRaw), tokenDecimals) : order.fillTokenRaw;
  const quote = formatUnits(BigInt(order.fillQuoteRaw), decimals);
  return ` · ${token} tokens / ${quote} ${order.quoteSymbol}`;
}

function remainingLabel(ms: number): string {
  if (ms <= 0) return "0m";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

async function api<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const token = await getAccessToken();
  if (!token) throw new Error("Sign in to continue.");
  const res = await fetch(path, {
    method,
    headers: {
      accept: "application/json",
      authorization: `Bearer ${token}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "Request failed.");
  return data as T;
}
