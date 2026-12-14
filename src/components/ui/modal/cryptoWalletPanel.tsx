"use client";

/**
 * Crypto wallet tab of the Deposit and withdraw popup (design/js/shell.js `deposit:` view, tab "crypto"):
 * Deposit · Withdraw · Import · Export for the user's RaptorX Base wallet, plus the account links row.
 *
 * Wallet actions go through the trading hooks (src/hooks/trading):
 * - Withdraw: useWithdraw — the server prepares the exact transaction (fee, checks, warnings), the browser checks
 *   it, Privy signs it in its own window, and it is recorded once it is on Base. From the trading wallet only.
 * - Import: useWalletSecurity — what is typed goes straight to Privy, never to RaptorX (rules: lib/trading/seedPhrase).
 * - Export: useWalletSecurity — the key is shown in Privy's own window; this code never sees it.
 *
 * Styles: styles/pages/wallet.css (scoped under .rx-dw inside the .rx-acct popup root).
 */

import "@/styles/pages/wallet.css";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import Link from "next/link";
import clsx from "clsx";
import copy from "copy-to-clipboard";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Clock,
  Eye,
  List,
  Wallet as WalletIcon,
} from "lucide-react";
import { getAddress, isAddress, parseUnits, zeroAddress } from "viem";
import { ACCOUNT_HUB, WITHDRAWALS_HREF } from "@/lib/appRoutes";
import { StatusBadge, statusTone } from "@/components/ui/modal/ordersUi";
import { TokenMark, shortAmount, tokenLogo, whenText } from "@/components/trading/tradeUi";
import { NATIVE_ETH_ADDRESS, explorerTxUrl } from "@/lib/contracts/trading";
import type { WithdrawQuote, WithdrawRequest } from "@/lib/contracts/withdraw";
import { useTradingWallet } from "@/hooks/trading/useTradingWallet";
import { isUserRejection } from "@/hooks/trading/useSwap";
import { useWalletSecurity } from "@/hooks/trading/useWalletSecurity";
import { AnyDepositSection, useAnyDepositFor } from "@/components/ui/modal/anyDepositSection";
import { useWithdraw, useWithdrawOptions, useWithdrawals } from "@/hooks/trading/useWithdraw";
import {
  SECRET_INPUT_CLASS,
  SECRET_INPUT_PROPS,
  SECRET_MASK_STYLE,
  clearSecretInput,
} from "@/lib/trading/seedPhrase";
import {
  CW_ASSETS,
  ZERO,
  fmtToken,
  fmtUsd,
  shortAddr,
  toInputAmount,
  useBaseWalletBalances,
  type CwBalances,
  type CwWallet,
} from "./cryptoWalletData";

export type CwMode = "deposit" | "withdraw" | "import" | "export";

const MODES: readonly (readonly [CwMode, string])[] = [
  ["deposit", "Deposit"],
  ["withdraw", "Withdraw"],
  ["import", "Import"],
  ["export", "Export"],
];

type PanelProps = {
  /** From useCryptoWallets(): the RaptorX wallet first */
  wallets: CwWallet[];
  /** Privy finished loading */
  ready: boolean;
  /** Signed in through Privy (sending, importing and exporting need it) */
  privyAuth: boolean;
  /** The popup's footer element; the current view renders its buttons there */
  footSlot: HTMLElement | null;
  onClose: () => void;
  initialMode?: CwMode;
  /** True while a withdrawal, import or export is in progress (the popup then ignores outside clicks / Esc) */
  onBusyChange?: (busy: boolean) => void;
  /** Why the server couldn't set up the wallet, if it couldn't */
  walletError?: string | null;
  /** Make a wallet the one that trades and withdraws */
  onSetActive?: (address: string) => Promise<unknown>;
  settingActive?: boolean;
};

/**
 * Body rows of the Crypto wallet tab (modes, wallet picker, the current view); the view's buttons go
 * into `footSlot`. The popup renders the account tabs above and the account links below.
 */
export function CryptoWalletPanel({
  wallets,
  ready,
  privyAuth,
  footSlot,
  onClose,
  initialMode = "deposit",
  onBusyChange,
  walletError = null,
  onSetActive,
  settingActive = false,
}: PanelProps) {
  const [mode, setMode] = useState<CwMode>(initialMode);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wallet =
    wallets.find((w) => w.address.toLowerCase() === picked?.toLowerCase()) ??
    wallets.find((w) => w.isActive) ??
    wallets[0] ??
    null;
  const [activeError, setActiveError] = useState<string | null>(null);
  const makeActive = async (address: string) => {
    if (!onSetActive || settingActive) return;
    setActiveError(null);
    try {
      await onSetActive(address);
    } catch (e) {
      setActiveError(errorText(e) || "That didn't work. Please try again.");
    }
  };
  const balances = useBaseWalletBalances(wallet?.address);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  const frame = { slot: footSlot };
  const done = (
    <button type="button" className="rx-btn rx-btn--secondary rx-btn--block" onClick={onClose}>
      Done
    </button>
  );

  let view: ReactNode;
  if (!ready || !wallet) {
    view = (
      <CwFrame {...frame} foot={done}>
        {!ready ? (
          <div className="dw-loading" role="status">
            <span className="rx-spin" aria-hidden="true" />
            Loading your wallet…
          </div>
        ) : (
          <CwNote>
            {privyAuth
              ? walletError || "Your RaptorX wallet is still being set up. If you just logged in, give it a few seconds."
              : "Log in to see your RaptorX wallet."}
          </CwNote>
        )}
      </CwFrame>
    );
  } else if (mode === "deposit") {
    view = (
      <CwDeposit
        {...frame}
        wallet={wallet}
        balances={balances.data}
        loading={balances.isLoading}
        failed={balances.isError}
        onRetry={() => void balances.refetch()}
        foot={done}
      />
    );
  } else if (mode === "withdraw") {
    view = (
      <CwWithdraw
        key={wallet.address}
        {...frame}
        wallet={wallet}
        privyAuth={privyAuth}
        onSent={() => void balances.refetch()}
        onBusy={setBusy}
        onClose={onClose}
      />
    );
  } else if (mode === "import") {
    view = (
      <CwImport
        {...frame}
        wallets={wallets}
        privyAuth={privyAuth}
        onBusy={setBusy}
        onImported={(address) => setPicked(address)}
        onClose={onClose}
      />
    );
  } else {
    view = (
      <CwExport
        key={wallet.address}
        {...frame}
        wallet={wallet}
        privyAuth={privyAuth}
        onBusy={setBusy}
      />
    );
  }

  return (
    <>
      <div className="rx-seg dw-modes cw-modes" role="group" aria-label="Crypto wallet action">
        {MODES.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={mode === key}
            className={clsx("rx-seg__item", mode === key && "is-active")}
            onClick={() => !busy && setMode(key)}
            disabled={busy && mode !== key}
          >
            {label}
          </button>
        ))}
      </div>
      {wallets.length > 1 && mode !== "import" ? (
        <div className="rx-field">
          <span className="rx-label" id="cw-wallet-label">
            Wallet
          </span>
          <div className="rx-seg cw-wallets" role="group" aria-labelledby="cw-wallet-label">
            {wallets.map((w) => {
              const on = w.address === wallet?.address;
              return (
                <button
                  key={w.address}
                  type="button"
                  aria-pressed={on}
                  className={clsx("rx-seg__item", on && "is-active")}
                  onClick={() => !busy && setPicked(w.address)}
                  disabled={busy && !on}
                >
                  {w.label}
                  <span className="rx-num">{shortAddr(w.address)}</span>
                </button>
              );
            })}
          </div>
          {wallet && wallet.kind !== "external" ? (
            wallet.isActive ? (
              <span className="rx-help">Trades and withdrawals use this wallet.</span>
            ) : wallet.isActive === false ? (
              <span className="rx-help">
                Another wallet trades now.{" "}
                <button type="button" className="cw-retry" onClick={() => void makeActive(wallet.address)} disabled={busy || settingActive}>
                  {settingActive ? "Switching…" : "Trade with this one"}
                </button>
              </span>
            ) : null
          ) : null}
          {activeError ? (
            <span className="rx-help rx-help--error" role="alert">
              {activeError}
            </span>
          ) : null}
        </div>
      ) : null}
      {view}
    </>
  );
}

/* ---------------- layout ---------------- */

/** The popup's footer element: each view renders its buttons there through a portal, so the rows above
 *  (account tabs, modes) stay mounted and keep focus while the view changes. */
type FrameProps = { slot: HTMLElement | null };

function CwFrame({
  slot,
  foot,
  children,
}: FrameProps & { foot: ReactNode; children: ReactNode }) {
  return (
    <>
      {children}
      {slot ? createPortal(foot, slot) : null}
    </>
  );
}

function CwNote({ children }: { children: ReactNode }) {
  return (
    <div className="acct-alert acct-alert--muted" role="note">
      <WalletIcon className="size-4" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}

function CwError({ children }: { children: ReactNode }) {
  return (
    <div className="acct-alert acct-alert--down" role="alert">
      <CircleAlert className="size-4" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}

const Spin = () => <span className="rx-spin" aria-hidden="true" />;

/** Text of an error from Privy / viem / a wallet, without stack details. */
function errorText(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string } | null;
  const msg = (err?.shortMessage || err?.message || "").split("\n")[0].trim();
  return msg.length > 180 ? `${msg.slice(0, 177)}…` : msg;
}

/* ---------------- Deposit ---------------- */

function CwDeposit({
  slot,
  foot,
  wallet,
  balances,
  loading,
  failed,
  onRetry,
}: FrameProps & {
  foot: ReactNode;
  wallet: CwWallet;
  balances: CwBalances | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const owner =
    wallet.kind === "raptorx"
      ? "your RaptorX wallet"
      : wallet.kind === "imported"
        ? "your imported wallet"
        : `your ${wallet.label} wallet`;
  const tokens = balances
    ? CW_ASSETS.filter((a) => a.key !== "ETH" && balances[a.key] > ZERO)
    : [];
  const ethUsd =
    balances && balances.ethUsd != null
      ? (Number(balances.ETH) / 1e18) * balances.ethUsd
      : null;
  // any-coin deposits: only for the RaptorX wallet that trades (the server's active wallet)
  const anyDeposit = useAnyDepositFor(wallet.kind === "external" ? null : wallet.address);

  return (
    <CwFrame slot={slot} foot={foot}>
      <div className="acct-intro">
        <h3 className="rx-h3">
          Base wallet · {wallet.kind === "external" ? wallet.label : "RaptorX"}
        </h3>
        {anyDeposit ? (
          <p>
            Send ETH or any Base token on Base. You can also send coins on Ethereum, Arbitrum and other EVM
            networks to this same address: they&apos;re turned into ETH on Base for you.
          </p>
        ) : (
          <p>
            Send ETH or any Base token to this address. Only use the Base network; other
            networks will be lost.
          </p>
        )}
      </div>
      <div className="rx-field">
        <span className="rx-label">Base address · {owner}</span>
        <div className="dw-addr">
          <Image className="dw-ico" src="/images/brands/base.webp" alt="" width={18} height={18} />
          <span className="dw-addr__v" aria-label="Base deposit address">
            {wallet.address}
          </span>
          <button
            type="button"
            className={clsx("rx-btn rx-btn--secondary rx-btn--s", copied && "is-done")}
            onClick={() => {
              copy(wallet.address);
              setCopied(true);
              if (timer.current) clearTimeout(timer.current);
              timer.current = setTimeout(() => setCopied(false), 2000);
            }}
            aria-label={copied ? "Deposit address copied" : "Copy deposit address"}
          >
            {copied ? (
              <>
                <Check className="size-3.5" aria-hidden="true" />
                Copied
              </>
            ) : (
              "Copy"
            )}
          </button>
        </div>
      </div>
      <div className="rx-well dw-bal">
        <span className="rx-small">Wallet balance</span>
        <span className="dw-bal__v cw-bal">
          {loading ? (
            <span className="rx-skel" aria-label="Loading balance" />
          ) : failed || !balances ? (
            <button type="button" className="cw-retry" onClick={onRetry}>
              Couldn&apos;t load · Retry
            </button>
          ) : (
            <span>
              {fmtToken(balances.ETH, 18)} ETH
              {ethUsd != null ? <small> ({fmtUsd(ethUsd)})</small> : null}
            </span>
          )}
        </span>
      </div>
      {tokens.length ? (
        <p className="rx-help cw-tokens">
          Also in this wallet:{" "}
          {tokens.map((a, i) => (
            <span key={a.key}>
              {i ? " · " : ""}
              <span className="rx-num">
                {fmtToken(balances![a.key], a.decimals)} {a.key}
              </span>
            </span>
          ))}
        </p>
      ) : null}
      {anyDeposit ? <AnyDepositSection state={anyDeposit} /> : null}
    </CwFrame>
  );
}

/* ---------------- Withdraw ---------------- */

type AmountCheck = { value: bigint | null; error: string | null };

function checkAmount(input: string, decimals: number, symbol: string): AmountCheck {
  const s = input.trim();
  if (!s) return { value: null, error: null };
  if (!/^\d*\.?\d*$/.test(s) || s === ".") return { value: null, error: "Enter a number, like 0.05." };
  const frac = s.split(".")[1] ?? "";
  if (frac.length > decimals)
    return { value: null, error: `${symbol} has at most ${decimals} decimals.` };
  let value: bigint;
  try {
    value = parseUnits(s, decimals);
  } catch {
    return { value: null, error: "Enter a number, like 0.05." };
  }
  if (value <= ZERO) return { value: null, error: "Enter an amount above 0." };
  return { value, error: null };
}

/** Quick checks while typing; the server checks the address again (and looks it up on Base). */
function checkRecipient(input: string, self: string): string | null {
  const s = input.trim();
  if (!s) return null;
  if (!isAddress(s, { strict: false }))
    return "Enter a Base address: 0x followed by 40 letters and numbers.";
  if (!isAddress(s))
    return "This address's capital letters don't match its checksum. Copy it again from the source.";
  const lower = s.toLowerCase();
  if (lower === self.toLowerCase()) return "That's this wallet's own address.";
  if (lower === zeroAddress) return "Funds sent to the zero address are lost.";
  if (CW_ASSETS.some((a) => a.token?.toLowerCase() === lower))
    return "That's a token contract, not a wallet. Funds sent there are lost.";
  return null;
}

/** Floor a raw amount to `frac` decimals (for the 25% / 50% buttons). */
function floorTo(raw: bigint, decimals: number, frac: number): bigint {
  if (decimals <= frac) return raw;
  const unit = BigInt(10) ** BigInt(decimals - frac);
  return (raw / unit) * unit;
}

/** An asset that can be sent: ETH, USDC and WETH first, then tokens bought here. */
type SendAsset = { address: string; symbol: string; icon: string | null };

const CORE_ASSETS: readonly SendAsset[] = CW_ASSETS.map((a) => ({
  address: a.token ?? NATIVE_ETH_ADDRESS,
  symbol: a.key,
  icon: a.icon,
}));
/** Tokens offered besides ETH, USDC and WETH. */
const MAX_OTHER_ASSETS = 6;

function AssetIcon({ asset }: { asset: SendAsset }) {
  const [failed, setFailed] = useState(false);
  return asset.icon && !failed ? (
    <Image className="cw-tok" src={asset.icon} alt="" width={16} height={16} onError={() => setFailed(true)} />
  ) : (
    <span className="cw-tok cw-tok--mono" aria-hidden="true">
      {asset.symbol.slice(0, 1).toUpperCase()}
    </span>
  );
}

function CwWithdraw({
  slot,
  wallet,
  privyAuth,
  onSent,
  onBusy,
  onClose,
}: FrameProps & {
  wallet: CwWallet;
  privyAuth: boolean;
  onSent: () => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const [assetAddr, setAssetAddr] = useState<string>(NATIVE_ETH_ADDRESS);
  const [amount, setAmount] = useState("");
  /** "Max" was pressed: the server works out the exact most (ETH less the fee). */
  const [maxed, setMaxed] = useState(false);
  const [to, setTo] = useState("");
  const [view, setView] = useState<"form" | "confirm" | "sent">("form");
  const [prepared, setPrepared] = useState<{ request: WithdrawRequest; quote: WithdrawQuote; at: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const w = useWithdraw();
  const { balances } = useTradingWallet();
  const sendable = privyAuth && wallet.kind !== "external" && wallet.isActive === true;
  const assets = useMemo<SendAsset[]>(() => {
    const core = new Set(CORE_ASSETS.map((a) => a.address.toLowerCase()));
    const others = (balances?.tokens ?? [])
      .filter((t) => t.amount.raw !== "0" && !core.has(t.token.address.toLowerCase()))
      .slice(0, MAX_OTHER_ASSETS)
      .map((t) => ({ address: t.token.address, symbol: t.token.symbol, icon: t.token.logoUrl }));
    return [...CORE_ASSETS, ...others];
  }, [balances]);
  const asset = assets.find((a) => a.address === assetAddr) ?? assets[0];
  const isEth = asset.address === NATIVE_ETH_ADDRESS;

  const options = useWithdrawOptions(asset.address, { wallet: wallet.address, enabled: sendable && view === "form" });
  const opt = options.data ?? null;
  const decimals = opt?.token.decimals ?? (isEth ? 18 : 6);
  const available = opt ? BigInt(opt.available.raw) : null;
  const max = opt ? BigInt(opt.max.raw) : null;

  const amt = checkAmount(amount, decimals, asset.symbol);
  let amountError = amt.error;
  if (!amountError && amt.value != null && available != null && max != null) {
    if (amt.value > available)
      amountError = `That's more than your available ${fmtToken(available, decimals)} ${asset.symbol}.`;
    else if (amt.value > max)
      amountError = `The most you can send is ${fmtToken(max, decimals)} ${asset.symbol}; the rest pays the network fee.`;
  }
  const gasError =
    opt && !opt.canPayNetworkFee && amt.value != null && !amountError
      ? `You need a little ETH on Base to pay the network fee for sending ${asset.symbol}.`
      : null;
  const toError = checkRecipient(to, wallet.address);
  const serverErr = w.error;
  const amountMsg = amountError ?? gasError ?? serverErr?.fields?.amount ?? serverErr?.fields?.token ?? null;
  const toMsg = toError ?? serverErr?.fields?.to ?? null;

  const cantSend = !privyAuth
    ? `Withdraw from the ${wallet.label} app; RaptorX can only send from your RaptorX wallet.`
    : wallet.kind === "external"
      ? `Withdraw from the ${wallet.label} app.`
      : wallet.isActive === false
        ? "Withdrawals are sent from the wallet that trades. Choose “Trade with this one” first."
        : wallet.isActive === undefined
          ? "Your wallet is still being set up. Try again in a moment."
          : null;

  const preparing = w.step === "preparing";
  const sending = w.step === "signing";
  const ready = !cantSend && !!opt && amt.value != null && !amountError && !gasError && !!to.trim() && !toError;

  useEffect(() => {
    onBusy(sending);
    return () => onBusy(false);
  }, [sending, onBusy]);

  const clearErrors = () => {
    setNotice(null);
    if (w.error) w.reset();
  };

  const setShare = (pct: number) => {
    if (available == null || max == null) return;
    clearErrors();
    let raw = (available * BigInt(pct)) / BigInt(100);
    if (raw > max) raw = max;
    if (pct < 100) raw = floorTo(raw, decimals, 6);
    setMaxed(pct === 100);
    setAmount(raw > ZERO ? toInputAmount(raw, decimals) : "0");
  };

  const request = (): WithdrawRequest | null =>
    amt.value == null ? null : { token: asset.address, amount: maxed ? "max" : amt.value.toString(), to: to.trim() };

  const review = async () => {
    const req = request();
    if (!ready || !req) return;
    setNotice(null);
    const quote = await w.prepare(req);
    if (!quote) return;
    setPrepared({ request: req, quote, at: Date.now() });
    setView("confirm");
  };

  const send = async () => {
    if (!prepared || sending || preparing) return;
    setNotice(null);
    // an old quote has old fees: get a new one and show it before anything is signed
    if (Date.now() - prepared.at > (prepared.quote.expiresInSeconds - 10) * 1000) {
      const quote = await w.prepare(prepared.request);
      if (!quote) return;
      setPrepared({ request: prepared.request, quote, at: Date.now() });
      setNotice("The network fee was updated. Check the details and confirm again.");
      return;
    }
    const out = await w.send(prepared.request, prepared.quote);
    if (out === "cancelled") setNotice("You cancelled the withdrawal. Nothing was sent.");
    if (out === "sent") {
      setView("sent");
      onSent();
    }
  };

  /* sent: tx link + confirmation status */
  if (view === "sent" && prepared && w.txHash) {
    const q = prepared.quote;
    const status = w.result?.status ?? (w.step === "done" ? "unknown" : "pending");
    return (
      <CwFrame
        slot={slot}
        foot={
          <button type="button" className="rx-btn rx-btn--secondary rx-btn--block" onClick={onClose}>
            Done
          </button>
        }
      >
        {status === "failed" ? (
          <CwError>
            <b>The withdrawal failed on Base.</b> The {q.token.symbol} stayed in your wallet; only the
            network fee was used.
          </CwError>
        ) : (
          <div className="acct-alert acct-alert--up" role="status">
            {status === "pending" ? <Spin /> : <Check className="size-4" aria-hidden="true" />}
            <p>
              <b>Withdrawal sent.</b> {q.amount.amount} {q.token.symbol} to{" "}
              <span className="rx-num">{shortAddr(q.to)}</span>.{" "}
              {status === "pending"
                ? "Waiting for Base to confirm it…"
                : status === "confirmed"
                  ? "Confirmed on Base."
                  : "Check BaseScan for its status."}
            </p>
          </div>
        )}
        <a
          className="rx-btn rx-btn--secondary rx-btn--block"
          href={explorerTxUrl(w.txHash)}
          target="_blank"
          rel="noopener noreferrer"
        >
          View on BaseScan
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </a>
        <p className="rx-help cw-hash">
          Transaction <span className="rx-num">{shortAddr(w.txHash)}</span>
        </p>
      </CwFrame>
    );
  }

  /* confirm: restate everything before anything is sent */
  if (view === "confirm" && prepared) {
    const q = prepared.quote;
    const error = w.step === "error" ? (w.error?.message ?? null) : null;
    return (
      <CwFrame
        slot={slot}
        foot={
          <>
            <button
              type="button"
              className="rx-btn rx-btn--primary rx-btn--block"
              onClick={() => void send()}
              disabled={sending || preparing}
              aria-busy={sending || preparing || undefined}
            >
              {sending ? (
                <>
                  <Spin />
                  Confirm in the Privy window…
                </>
              ) : preparing ? (
                <>
                  <Spin />
                  Updating the fee…
                </>
              ) : error ? (
                "Try again"
              ) : (
                "Confirm withdrawal"
              )}
            </button>
            <button
              type="button"
              className="rx-btn rx-btn--secondary rx-btn--block"
              onClick={() => {
                clearErrors();
                setView("form");
              }}
              disabled={sending || preparing}
            >
              Back
            </button>
          </>
        }
      >
        <div className="acct-intro">
          <h3 className="rx-h3">Confirm withdrawal</h3>
          <p>Check every detail before you send.</p>
        </div>
        {error ? <CwError>{error}</CwError> : null}
        {notice ? <CwNote>{notice}</CwNote> : null}
        {q.warnings.map((warning) =>
          warning.level === "danger" ? (
            <CwError key={warning.code}>
              <b>{warning.message}</b>
            </CwError>
          ) : (
            <CwNote key={warning.code}>{warning.message}</CwNote>
          ),
        )}
        {q.firstTime && q.warnings.length === 0 ? (
          <CwNote>You haven&apos;t sent to this address from RaptorX before.</CwNote>
        ) : null}
        <dl className="rx-flat acct-kv cw-sum">
          <div className="acct-kv__row">
            <dt>Amount</dt>
            <dd className="rx-num">
              <AssetIcon asset={asset} />
              {q.amount.amount} {q.token.symbol}
              {q.valueUsd != null ? <small> ({fmtUsd(q.valueUsd)})</small> : null}
            </dd>
          </div>
          <div className="acct-kv__row cw-sum__to">
            <dt>Send to</dt>
            <dd className="rx-num">{getAddress(q.to)}</dd>
          </div>
          <div className="acct-kv__row">
            <dt>From</dt>
            <dd>
              {wallet.label} · <span className="rx-num">{shortAddr(q.from)}</span>
            </dd>
          </div>
          <div className="acct-kv__row">
            <dt>Network</dt>
            <dd>
              <Image className="cw-tok" src="/images/brands/base.webp" alt="" width={16} height={16} />
              Base
            </dd>
          </div>
          <div className="acct-kv__row">
            <dt>Network fee</dt>
            <dd className="rx-num">
              {q.networkFee.usd != null
                ? q.networkFee.usd < 0.01
                  ? "<$0.01"
                  : fmtUsd(q.networkFee.usd)
                : `${fmtToken(BigInt(q.networkFee.wei), 18)} ETH`}
            </dd>
          </div>
        </dl>
        <div className="acct-alert dw-warn" role="note">
          <p>
            <b>Withdrawals can&apos;t be reversed.</b> Funds sent to a wrong address or to an
            address on another network are lost.
          </p>
        </div>
      </CwFrame>
    );
  }

  /* form */
  return (
    <CwFrame
      slot={slot}
      foot={
        <>
          <button
            type="button"
            className="rx-btn rx-btn--primary rx-btn--block"
            onClick={() => void review()}
            disabled={!ready || preparing}
            aria-busy={preparing || undefined}
          >
            {preparing ? (
              <>
                <Spin />
                Checking…
              </>
            ) : (
              "Withdraw"
            )}
          </button>
          {cantSend ? <p className="rx-help m-0">{cantSend}</p> : null}
        </>
      }
    >
      {options.isError && !opt ? (
        <CwError>
          {options.error?.message || "Couldn't read your balance on Base."}{" "}
          <button type="button" className="cw-retry" onClick={() => void options.refetch()}>
            Retry
          </button>
        </CwError>
      ) : null}
      {serverErr && !serverErr.fields?.amount && !serverErr.fields?.to && !serverErr.fields?.token ? (
        <CwError>{serverErr.message}</CwError>
      ) : null}
      <div className="rx-field">
        <span className="rx-label" id="cw-asset-label">
          Asset
        </span>
        <div className="rx-seg dw-assets" role="group" aria-labelledby="cw-asset-label">
          {assets.map((a) => (
            <button
              key={a.address}
              type="button"
              aria-pressed={asset.address === a.address}
              className={clsx("rx-seg__item", asset.address === a.address && "is-active")}
              onClick={() => {
                clearErrors();
                setAssetAddr(a.address);
                setAmount("");
                setMaxed(false);
              }}
            >
              <AssetIcon asset={a} />
              {a.symbol}
            </button>
          ))}
        </div>
      </div>
      <div className="rx-field">
        <div className="dw-field-head">
          <label className="rx-label" htmlFor="cw-amount">
            Amount
          </label>
          <span className="rx-help">
            Available{" "}
            <span className="rx-num">
              {available != null ? `${fmtToken(available, decimals)} ${asset.symbol}` : "…"}
            </span>
          </span>
        </div>
        <div className={clsx("rx-input", amountMsg && "is-error")}>
          <input
            id="cw-amount"
            className="rx-num"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amount}
            onChange={(e) => {
              clearErrors();
              setMaxed(false);
              setAmount(e.target.value.replace(/,/g, ".").replace(/[^0-9.]/g, ""));
            }}
            aria-invalid={!!amountMsg || undefined}
            aria-describedby={amountMsg ? "cw-amount-err" : undefined}
          />
          <div className="rx-pct">
            <button type="button" onClick={() => setShare(25)} disabled={available == null}>
              25%
            </button>
            <button type="button" onClick={() => setShare(50)} disabled={available == null}>
              50%
            </button>
            <button type="button" onClick={() => setShare(100)} disabled={available == null}>
              Max
            </button>
          </div>
        </div>
        {amountMsg ? (
          <span className="rx-help rx-help--error" id="cw-amount-err" role="alert">
            {amountMsg}
          </span>
        ) : isEth && opt ? (
          <span className="rx-help">
            Max keeps about{" "}
            <span className="rx-num">
              {fmtToken(available != null && max != null ? available - max : BigInt(opt.networkFee.wei), 18)} ETH
            </span>{" "}
            for the network fee.
          </span>
        ) : null}
      </div>
      <div className="rx-field">
        <label className="rx-label" htmlFor="cw-to">
          Send to (Base address)
        </label>
        <div className={clsx("rx-input", toMsg && "is-error")}>
          <input
            id="cw-to"
            className="rx-num cw-to"
            type="text"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="0x…"
            value={to}
            onChange={(e) => {
              clearErrors();
              setTo(e.target.value);
            }}
            aria-invalid={!!toMsg || undefined}
            aria-describedby="cw-to-help"
          />
        </div>
        <span
          className={clsx("rx-help", toMsg && "rx-help--error")}
          id="cw-to-help"
          role={toMsg ? "alert" : undefined}
        >
          {toMsg ?? "Double-check the address. Withdrawals can't be reversed."}
        </span>
      </div>
      {privyAuth ? <RecentWithdrawals onNavigate={onClose} /> : null}
    </CwFrame>
  );
}

/** The last few withdrawals, under the form; nothing until there is one. */
const RECENT = 3;

function RecentWithdrawals({ onNavigate }: { onNavigate: () => void }) {
  const q = useWithdrawals();
  const first = q.data?.pages[0];
  const list = first?.withdrawals.slice(0, RECENT) ?? [];
  if (!list.length) return null;
  return (
    <section className="cw-recent" aria-label="Recent withdrawals">
      <div className="dw-field-head">
        <span className="rx-label">Recent withdrawals</span>
        <Link className="cw-recent__all" href={WITHDRAWALS_HREF} onClick={onNavigate}>
          See all
        </Link>
      </div>
      <ul>
        {list.map((w) => (
          <li key={w.id}>
            <a href={w.explorerUrl} target="_blank" rel="noopener noreferrer" title="View on BaseScan">
              <TokenMark symbol={w.token.symbol} logo={tokenLogo(w.token)} />
              <span className="cw-recent__t">
                <b className="rx-num">
                  {shortAmount(w.amount.amount)} {w.token.symbol}
                </b>
                <small>
                  to <span className="rx-num">{shortAddr(w.to)}</span> · {whenText(w.createdAt)}
                </small>
              </span>
              <StatusBadge tone={statusTone(w.status)}>
                {w.status === "confirmed" ? "Confirmed" : w.status === "failed" ? "Failed" : "Pending"}
              </StatusBadge>
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------- Import ---------------- */

function CwImport({
  slot,
  wallets,
  privyAuth,
  onBusy,
  onImported,
  onClose,
}: FrameProps & {
  wallets: CwWallet[];
  privyAuth: boolean;
  onBusy: (busy: boolean) => void;
  onImported: (address: `0x${string}`) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"phrase" | "key">("phrase");
  // Rules of lib/trading/seedPhrase: the box is uncontrolled (the secret is never in React state),
  // read once on submit, handed to Privy and cleared; also on switching and when this view closes.
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const [filled, setFilled] = useState(false);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imported, setImported] = useState<`0x${string}` | null>(null);
  const { importSeedPhrase, importPrivateKey, importing } = useWalletSecurity();

  useEffect(() => {
    const box = boxRef.current;
    return () => clearSecretInput(box);
  }, []);
  useEffect(() => {
    onBusy(importing);
    return () => onBusy(false);
  }, [importing, onBusy]);

  const clear = () => {
    clearSecretInput(boxRef.current);
    setFilled(false);
    setShown(false);
  };

  const already = wallets.find((w) => w.kind === "imported");
  const blocked = !privyAuth
    ? "Importing needs a RaptorX account you logged in to with email or a wallet through Privy."
    : already && !imported
      ? `You've already imported ${shortAddr(already.address)}. Privy allows one imported wallet per account.`
      : null;

  const submit = async () => {
    if (importing || blocked || !boxRef.current) return;
    setError(null);
    const run = kind === "phrase" ? importSeedPhrase : importPrivateKey;
    const pending = run(boxRef.current.value);
    clear();
    const res = await pending;
    if (res.ok) {
      setImported(res.address);
      onImported(res.address);
    } else {
      setError(res.message);
    }
  };

  const label = kind === "phrase" ? "Recovery phrase" : "Private key";

  return (
    <CwFrame
      slot={slot}
      foot={
        imported ? (
          <button type="button" className="rx-btn rx-btn--secondary rx-btn--block" onClick={onClose}>
            Done
          </button>
        ) : (
          <button
            type="button"
            className="rx-btn rx-btn--primary rx-btn--block"
            onClick={() => void submit()}
            disabled={importing || !!blocked || !filled}
            aria-busy={importing || undefined}
          >
            {importing ? (
              <>
                <Spin />
                Importing…
              </>
            ) : (
              "Import wallet"
            )}
          </button>
        )
      }
    >
      <div className="acct-intro">
        <h3 className="rx-h3">Import an existing wallet</h3>
        <p>
          Bring a Base wallet into RaptorX with its recovery phrase or private key. Privy, our
          wallet provider, secures it like your RaptorX wallet.
        </p>
      </div>
      {imported ? (
        <div className="acct-alert acct-alert--up" role="status">
          <Check className="size-4" aria-hidden="true" />
          <p>
            <b>Wallet imported.</b> <span className="rx-num">{shortAddr(imported)}</span> is now in
            your account. Pick it under Wallet to deposit to it or trade with it.
          </p>
        </div>
      ) : blocked ? (
        <CwNote>{blocked}</CwNote>
      ) : (
        <>
          {error ? <CwError>{error}</CwError> : null}
          <div className="rx-seg dw-assets" role="group" aria-label="Import with">
            {(
              [
                ["phrase", "Recovery phrase"],
                ["key", "Private key"],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                className={clsx("rx-seg__item", kind === k && "is-active")}
                onClick={() => {
                  setKind(k);
                  clear();
                  setError(null);
                }}
                disabled={importing}
              >
                {l}
              </button>
            ))}
          </div>
          <div className={`rx-field ${SECRET_INPUT_CLASS}`}>
            <label className="rx-label" htmlFor="cw-secret">
              {label}
            </label>
            <div className="cw-secret">
              <textarea
                {...SECRET_INPUT_PROPS}
                id="cw-secret"
                ref={boxRef}
                className={`cw-textarea ${SECRET_INPUT_CLASS}`}
                rows={3}
                style={shown ? undefined : SECRET_MASK_STYLE}
                // only whether something is there: the text itself stays in the box
                onInput={(e) => setFilled(e.currentTarget.value.trim().length > 0)}
                placeholder={
                  kind === "phrase"
                    ? "Enter your 12 or 24 words, separated by spaces"
                    : "Paste the private key (64 characters, with or without 0x)"
                }
                disabled={importing}
              />
              <button
                type="button"
                className="cw-eye"
                aria-label={`Hold to show the ${label.toLowerCase()}`}
                title="Hold to show"
                onPointerDown={() => setShown(true)}
                onPointerUp={() => setShown(false)}
                onPointerLeave={() => setShown(false)}
                onPointerCancel={() => setShown(false)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") setShown(true);
                }}
                onKeyUp={() => setShown(false)}
                onBlur={() => setShown(false)}
              >
                <Eye className="size-4" aria-hidden="true" />
              </button>
            </div>
            <span className="rx-help">
              RaptorX never stores your {kind === "phrase" ? "phrase" : "key"} or sends it to its
              servers, and will never ask for it anywhere else. Never share it with anyone.
            </span>
          </div>
          <p className="rx-help cw-limits">
            One imported wallet per account, added next to your RaptorX wallet. From a recovery
            phrase, its first account is imported.
          </p>
        </>
      )}
    </CwFrame>
  );
}

/* ---------------- Export ---------------- */

function CwExport({
  slot,
  wallet,
  privyAuth,
  onBusy,
}: FrameProps & {
  wallet: CwWallet;
  privyAuth: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const [ack, setAck] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { exportWallet } = useWalletSecurity();

  const unavailable =
    wallet.kind === "external"
      ? `This wallet lives in ${wallet.label}. Export its key from the ${wallet.label} app.`
      : !privyAuth
        ? "Log in again to export your RaptorX wallet."
        : null;

  const reveal = async () => {
    if (!ack || opening || unavailable) return;
    setError(null);
    setOpening(true);
    onBusy(true);
    try {
      // Privy shows the key in its own secure window and resolves when the user closes it
      await exportWallet(wallet.address);
    } catch (e) {
      if (!isUserRejection(e))
        setError(`Privy couldn't open the export window${errorText(e) ? `: ${errorText(e)}` : "."}`);
    } finally {
      setOpening(false);
      onBusy(false);
    }
  };

  return (
    <CwFrame
      slot={slot}
      foot={
        <button
          type="button"
          className="rx-btn rx-btn--secondary rx-btn--block"
          onClick={() => void reveal()}
          disabled={!ack || opening || !!unavailable}
          aria-busy={opening || undefined}
        >
          {opening ? (
            <>
              <Spin />
              Opening the Privy window…
            </>
          ) : (
            "Reveal private key"
          )}
        </button>
      }
    >
      <div className="acct-intro">
        <h3 className="rx-h3">Export your wallet</h3>
        <p>
          Reveal the private key for <span className="rx-num">{shortAddr(wallet.address)}</span> to
          use it in another wallet app.
        </p>
      </div>
      {unavailable ? <CwNote>{unavailable}</CwNote> : null}
      {error ? <CwError>{error}</CwError> : null}
      <div className="acct-alert dw-warn" role="note">
        <p>
          <b>Anyone with this key controls your funds.</b> Reveal it only on a device you trust, and
          never paste it into a website or chat.
        </p>
      </div>
      <label className="cw-check">
        <input
          type="checkbox"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
          disabled={!!unavailable}
        />
        I understand and want to reveal my private key
      </label>
      <p className="rx-help m-0">
        The key opens in Privy&apos;s secure window. RaptorX never sees it.
      </p>
    </CwFrame>
  );
}

/* ---------------- account links ---------------- */

/** Portfolio · Orders & positions · Report history (the account pages), at the bottom of the popup body. */
export function DwHubLinks({ onNavigate }: { onNavigate: () => void }) {
  return (
    <nav className="dw-hub" aria-label="Your account">
      <Link href={ACCOUNT_HUB.portfolio} className="dw-hub__a" onClick={onNavigate}>
        <WalletIcon className="size-3.5" aria-hidden="true" />
        <span>Portfolio</span>
      </Link>
      <Link href={ACCOUNT_HUB.orders} className="dw-hub__a" onClick={onNavigate}>
        <List className="size-3.5" aria-hidden="true" />
        <span>Orders &amp; positions</span>
      </Link>
      <Link href={ACCOUNT_HUB.history} className="dw-hub__a" onClick={onNavigate}>
        <Clock className="size-3.5" aria-hidden="true" />
        <span>Report history</span>
      </Link>
    </nav>
  );
}
