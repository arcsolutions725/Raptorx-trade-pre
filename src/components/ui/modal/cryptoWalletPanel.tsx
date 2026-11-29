"use client";

/**
 * Crypto wallet tab of the Deposit and withdraw popup (design/js/shell.js `deposit:` view, tab "crypto"):
 * Deposit · Withdraw · Import · Export for the user's RaptorX Base wallet, plus the account links row.
 *
 * Wallet actions go through Privy (the wallet provider):
 * - Withdraw: `useSendTransaction` (embedded wallets, chain 8453) — Privy shows its own confirmation too.
 *   External wallets: `useWallets()` → `switchChain(8453)` + `getEthereumProvider()`.
 * - Import: `useImportWallet().importWallet({ privateKey })`. A recovery phrase is turned into the private key
 *   of its first account here in the browser; the secret is never stored, logged or sent to RaptorX.
 * - Export: `usePrivy().exportWallet({ address })` — the key is shown in Privy's own window; this code never sees it.
 *
 * Styles: styles/pages/wallet.css (scoped under .rx-dw inside the .rx-acct popup root).
 */

import "@/styles/pages/wallet.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
  List,
  Wallet as WalletIcon,
} from "lucide-react";
import {
  useImportWallet,
  usePrivy,
  useSendTransaction,
  useWallets,
} from "@privy-io/react-auth";
import {
  bytesToHex,
  createWalletClient,
  custom,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  isAddress,
  parseUnits,
  sha256,
  zeroAddress,
} from "viem";
import { english, mnemonicToAccount, privateKeyToAddress } from "viem/accounts";
import { base } from "viem/chains";
import { ACCOUNT_HUB } from "@/lib/appRoutes";
import {
  BASE_CHAIN_ID,
  CW_ASSETS,
  GAS_TOKEN_TRANSFER,
  ZERO,
  baseClient,
  ethGasReserve,
  fmtToken,
  fmtUsd,
  shortAddr,
  toInputAmount,
  useBaseWalletBalances,
  type CwAssetKey,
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
}: PanelProps) {
  const [mode, setMode] = useState<CwMode>(initialMode);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wallet =
    wallets.find((w) => w.address.toLowerCase() === picked?.toLowerCase()) ?? wallets[0] ?? null;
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
              ? "Your RaptorX wallet is still being set up. If you just logged in, give it a few seconds."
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
        balances={balances.data}
        failed={balances.isError}
        onRetry={() => void balances.refetch()}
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

/** The user closed or declined the wallet prompt (Privy / EIP-1193 code 4001 messages). */
function isUserRejection(e: unknown): boolean {
  const err = e as { code?: unknown; message?: string; shortMessage?: string } | null;
  if (err?.code === 4001) return true;
  return /user rejected|rejected the request|rejected by the user|request rejected|user exited|user denied|user cancel/i.test(
    `${err?.message ?? ""} ${err?.shortMessage ?? ""}`,
  );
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

  return (
    <CwFrame slot={slot} foot={foot}>
      <div className="acct-intro">
        <h3 className="rx-h3">
          Base wallet · {wallet.kind === "external" ? wallet.label : "RaptorX"}
        </h3>
        <p>
          Send ETH or any Base token to this address. Only use the Base network; other
          networks will be lost.
        </p>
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
    </CwFrame>
  );
}

/* ---------------- Withdraw ---------------- */

type AmountCheck = { value: bigint | null; error: string | null };

function checkAmount(input: string, decimals: number, asset: CwAssetKey): AmountCheck {
  const s = input.trim();
  if (!s) return { value: null, error: null };
  if (!/^\d*\.?\d*$/.test(s) || s === ".") return { value: null, error: "Enter a number, like 0.05." };
  const frac = s.split(".")[1] ?? "";
  if (frac.length > decimals)
    return { value: null, error: `${asset} has at most ${decimals} decimals.` };
  let value: bigint;
  try {
    value = parseUnits(s, decimals);
  } catch {
    return { value: null, error: "Enter a number, like 0.05." };
  }
  if (value <= ZERO) return { value: null, error: "Enter an amount above 0." };
  return { value, error: null };
}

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

type Receipt = "pending" | "success" | "reverted" | "unknown";

function CwWithdraw({
  slot,
  wallet,
  privyAuth,
  balances,
  failed,
  onRetry,
  onSent,
  onBusy,
  onClose,
}: FrameProps & {
  wallet: CwWallet;
  privyAuth: boolean;
  balances: CwBalances | undefined;
  failed: boolean;
  onRetry: () => void;
  onSent: () => void;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const [assetKey, setAssetKey] = useState<CwAssetKey>("ETH");
  const [amount, setAmount] = useState("");
  const [to, setTo] = useState("");
  const [step, setStep] = useState<"form" | "confirm" | "sending" | "sent">("form");
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<`0x${string}` | null>(null);
  const [receipt, setReceipt] = useState<Receipt>("pending");
  const sendingRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const { sendTransaction } = useSendTransaction();
  const { wallets: connected } = useWallets();

  const asset = CW_ASSETS.find((a) => a.key === assetKey)!;
  const balance = balances ? balances[assetKey] : null;
  const reserve = ethGasReserve(balances?.maxFeePerGas ?? null);
  const amt = checkAmount(amount, asset.decimals, assetKey);
  let amountError = amt.error;
  if (!amountError && amt.value != null && balance != null) {
    if (amt.value > balance)
      amountError = `That's more than your available ${fmtToken(balance, asset.decimals)} ${assetKey}.`;
    else if (assetKey === "ETH" && amt.value + reserve > balance)
      amountError = `Leave about ${fmtToken(reserve, 18)} ETH in the wallet for the network fee.`;
  }
  let gasError: string | null = null;
  if (balances && assetKey !== "ETH" && amt.value != null && !amountError) {
    const need = balances.maxFeePerGas ? GAS_TOKEN_TRANSFER * balances.maxFeePerGas : ZERO;
    if (balances.ETH === ZERO || balances.ETH < need)
      gasError = `You need a little ETH on Base to pay the network fee for sending ${assetKey}.`;
  }
  const toError = checkRecipient(to, wallet.address);

  const external = wallet.kind === "external";
  const connectedWallet = connected.find(
    (w) => w.address.toLowerCase() === wallet.address.toLowerCase(),
  );
  const cantSend = !privyAuth
    ? `Withdraw from the ${wallet.label} app; RaptorX can only send from wallets connected through Privy.`
    : external && !connectedWallet
      ? `Connect ${wallet.label} again to withdraw from it.`
      : null;

  const ready =
    !cantSend &&
    !!balances &&
    amt.value != null &&
    !amountError &&
    !gasError &&
    !!to.trim() &&
    !toError;

  const setShare = (pct: number) => {
    if (balance == null) return;
    let raw = (balance * BigInt(pct)) / BigInt(100);
    if (assetKey === "ETH") {
      const max = balance > reserve ? balance - reserve : ZERO;
      if (raw > max) raw = max;
    }
    // 25% / 50% and ETH Max are rounded down to 6 decimals; token Max sends the exact balance
    if (pct < 100 || assetKey === "ETH") raw = floorTo(raw, asset.decimals, 6);
    setAmount(raw > ZERO ? toInputAmount(raw, asset.decimals) : "0");
  };

  const send = async () => {
    if (sendingRef.current || !ready || amt.value == null) return;
    sendingRef.current = true;
    setError(null);
    setStep("sending");
    onBusy(true);
    try {
      const recipient = getAddress(to.trim());
      const tx = asset.token
        ? {
            to: asset.token,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: "transfer",
              args: [recipient, amt.value],
            }),
          }
        : { to: recipient, value: amt.value };
      let txHash: `0x${string}`;
      if (!external) {
        const res = await sendTransaction(
          { ...tx, chainId: BASE_CHAIN_ID },
          {
            address: wallet.address,
            uiOptions: {
              description: `Withdraw ${amount.trim()} ${assetKey} to ${shortAddr(recipient)} on Base`,
              buttonText: "Send",
            },
          },
        );
        txHash = res.hash;
      } else {
        if (!connectedWallet) throw new Error(`Connect ${wallet.label} again to withdraw from it.`);
        await connectedWallet.switchChain(BASE_CHAIN_ID);
        const provider = await connectedWallet.getEthereumProvider();
        const client = createWalletClient({
          account: wallet.address,
          chain: base,
          transport: custom(provider),
        });
        txHash = await client.sendTransaction(tx);
      }
      if (!alive.current) return;
      setHash(txHash);
      setReceipt("pending");
      setStep("sent");
      onSent();
      baseClient
        .waitForTransactionReceipt({ hash: txHash, timeout: 180_000 })
        .then((r) => alive.current && setReceipt(r.status === "success" ? "success" : "reverted"))
        .catch(() => alive.current && setReceipt("unknown"))
        .finally(onSent);
    } catch (e) {
      if (!alive.current) return;
      setError(
        isUserRejection(e)
          ? "You cancelled the withdrawal. Nothing was sent."
          : `The withdrawal didn't go through${errorText(e) ? `: ${errorText(e)}` : "."} Check your balance before trying again.`,
      );
      setStep("confirm");
    } finally {
      sendingRef.current = false;
      onBusy(false);
    }
  };

  const assetIcon = (
    <Image className="cw-tok" src={asset.icon} alt="" width={16} height={16} />
  );

  /* sent: tx link + confirmation status */
  if (step === "sent" && hash) {
    const failedOnChain = receipt === "reverted";
    return (
      <CwFrame
        slot={slot}
        foot={
          <button type="button" className="rx-btn rx-btn--secondary rx-btn--block" onClick={onClose}>
            Done
          </button>
        }
      >
        {failedOnChain ? (
          <CwError>
            <b>The withdrawal failed on Base.</b> The {assetKey} stayed in your wallet; only the
            network fee was used.
          </CwError>
        ) : (
          <div className="acct-alert acct-alert--up" role="status">
            {receipt === "pending" ? <Spin /> : <Check className="size-4" aria-hidden="true" />}
            <p>
              <b>Withdrawal sent.</b> {amount.trim()} {assetKey} to{" "}
              <span className="rx-num">{shortAddr(getAddress(to.trim()))}</span>.{" "}
              {receipt === "pending"
                ? "Waiting for Base to confirm it…"
                : receipt === "success"
                  ? "Confirmed on Base."
                  : "Check BaseScan for its status."}
            </p>
          </div>
        )}
        <a
          className="rx-btn rx-btn--secondary rx-btn--block"
          href={`https://basescan.org/tx/${hash}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          View on BaseScan
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </a>
        <p className="rx-help cw-hash">
          Transaction <span className="rx-num">{shortAddr(hash)}</span>
        </p>
      </CwFrame>
    );
  }

  /* confirm: restate everything before anything is sent */
  if (step === "confirm" || step === "sending") {
    const sending = step === "sending";
    return (
      <CwFrame
        slot={slot}
        foot={
          <>
            <button
              type="button"
              className="rx-btn rx-btn--primary rx-btn--block"
              onClick={() => void send()}
              disabled={sending || !ready}
              aria-busy={sending || undefined}
            >
              {sending ? (
                <>
                  <Spin />
                  {external ? `Confirm in ${wallet.label}…` : "Confirm in the Privy window…"}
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
                setError(null);
                setStep("form");
              }}
              disabled={sending}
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
        {!sending && !ready ? (
          <CwError>
            {amountError || gasError || toError || "Your balance changed since you reviewed this."} Go
            back and check the withdrawal.
          </CwError>
        ) : null}
        <dl className="rx-flat acct-kv cw-sum">
          <div className="acct-kv__row">
            <dt>Amount</dt>
            <dd className="rx-num">
              {assetIcon}
              {amount.trim()} {assetKey}
            </dd>
          </div>
          <div className="acct-kv__row cw-sum__to">
            <dt>Send to</dt>
            <dd className="rx-num">{getAddress(to.trim())}</dd>
          </div>
          <div className="acct-kv__row">
            <dt>From</dt>
            <dd>
              {wallet.label} · <span className="rx-num">{shortAddr(wallet.address)}</span>
            </dd>
          </div>
          <div className="acct-kv__row">
            <dt>Network</dt>
            <dd>
              <Image className="cw-tok" src="/images/brands/base.webp" alt="" width={16} height={16} />
              Base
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
            onClick={() => ready && setStep("confirm")}
            disabled={!ready}
          >
            Withdraw
          </button>
          {cantSend ? <p className="rx-help m-0">{cantSend}</p> : null}
        </>
      }
    >
      {failed ? (
        <CwError>
          Couldn&apos;t read your balance on Base.{" "}
          <button type="button" className="cw-retry" onClick={onRetry}>
            Retry
          </button>
        </CwError>
      ) : null}
      <div className="rx-field">
        <span className="rx-label" id="cw-asset-label">
          Asset
        </span>
        <div className="rx-seg dw-assets" role="group" aria-labelledby="cw-asset-label">
          {CW_ASSETS.map((a) => (
            <button
              key={a.key}
              type="button"
              aria-pressed={assetKey === a.key}
              className={clsx("rx-seg__item", assetKey === a.key && "is-active")}
              onClick={() => {
                setAssetKey(a.key);
                setAmount("");
              }}
            >
              <Image className="cw-tok" src={a.icon} alt="" width={16} height={16} />
              {a.key}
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
              {balance != null ? `${fmtToken(balance, asset.decimals)} ${assetKey}` : "…"}
            </span>
          </span>
        </div>
        <div className={clsx("rx-input", amountError && "is-error")}>
          <input
            id="cw-amount"
            className="rx-num"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/,/g, ".").replace(/[^0-9.]/g, ""))}
            aria-invalid={!!amountError || undefined}
            aria-describedby={amountError || gasError ? "cw-amount-err" : undefined}
          />
          <div className="rx-pct">
            <button type="button" onClick={() => setShare(25)} disabled={balance == null}>
              25%
            </button>
            <button type="button" onClick={() => setShare(50)} disabled={balance == null}>
              50%
            </button>
            <button type="button" onClick={() => setShare(100)} disabled={balance == null}>
              Max
            </button>
          </div>
        </div>
        {amountError || gasError ? (
          <span className="rx-help rx-help--error" id="cw-amount-err" role="alert">
            {amountError || gasError}
          </span>
        ) : assetKey === "ETH" ? (
          <span className="rx-help">
            Max keeps about <span className="rx-num">{fmtToken(reserve, 18)} ETH</span> for the
            network fee.
          </span>
        ) : null}
      </div>
      <div className="rx-field">
        <label className="rx-label" htmlFor="cw-to">
          Send to (Base address)
        </label>
        <div className={clsx("rx-input", toError && "is-error")}>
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
            onChange={(e) => setTo(e.target.value)}
            aria-invalid={!!toError || undefined}
            aria-describedby="cw-to-help"
          />
        </div>
        <span
          className={clsx("rx-help", toError && "rx-help--error")}
          id="cw-to-help"
          role={toError ? "alert" : undefined}
        >
          {toError ?? "Double-check the address. Withdrawals can't be reversed."}
        </span>
      </div>
    </CwFrame>
  );
}

/* ---------------- Import ---------------- */

const PHRASE_LENGTHS = [12, 15, 18, 21, 24];

/** BIP-39 check of an English recovery phrase: every word in the list and the checksum right. */
function phraseProblem(words: string[]): string | null {
  if (!PHRASE_LENGTHS.includes(words.length))
    return `A recovery phrase has 12 or 24 words; this has ${words.length}.`;
  const idx = words.map((w) => english.indexOf(w));
  const unknown = idx.findIndex((i) => i < 0);
  if (unknown >= 0) return `Word ${unknown + 1} isn't a recovery phrase word. Check its spelling.`;
  const bits = idx.map((i) => i.toString(2).padStart(11, "0")).join("");
  const cs = words.length / 3;
  const entropy = new Uint8Array(
    (bits.slice(0, bits.length - cs).match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)),
  );
  const hashBits = Array.from(sha256(entropy, "bytes"))
    .map((b) => b.toString(2).padStart(8, "0"))
    .join("");
  return hashBits.slice(0, cs) === bits.slice(-cs)
    ? null
    : "That recovery phrase isn't valid. Check each word and their order.";
}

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
  // the secret only lives in this box's state; it is cleared on hand-off to Privy, on switching
  // between phrase / key and when this view unmounts (other mode, other tab, popup closed)
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<`0x${string}` | null>(null);
  const { importWallet } = useImportWallet();

  const already = wallets.find((w) => w.kind === "imported");
  const blocked = !privyAuth
    ? "Importing needs a RaptorX account you logged in to with email or a wallet through Privy."
    : already && !imported
      ? `You've already imported ${shortAddr(already.address)}. Privy allows one imported wallet per account.`
      : null;

  const submit = async () => {
    if (importing || blocked || !secret.trim()) return;
    setError(null);
    let privateKey: `0x${string}`;
    let address: `0x${string}`;
    try {
      if (kind === "phrase") {
        const words = secret.trim().toLowerCase().split(/\s+/);
        const problem = phraseProblem(words);
        if (problem) {
          setError(problem);
          return;
        }
        const account = mnemonicToAccount(words.join(" "));
        const pk = account.getHdKey().privateKey;
        if (!pk) throw new Error("no key");
        privateKey = bytesToHex(pk);
        address = account.address;
      } else {
        const hex = secret.trim().replace(/^0x/i, "");
        if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
          setError("A private key is 64 characters, 0–9 and a–f, with or without 0x in front.");
          return;
        }
        privateKey = `0x${hex.toLowerCase()}`;
        address = privateKeyToAddress(privateKey);
      }
    } catch {
      setError(
        kind === "phrase"
          ? "That recovery phrase isn't valid. Check each word and their order."
          : "That private key isn't valid.",
      );
      return;
    }
    if (wallets.some((w) => w.address.toLowerCase() === address.toLowerCase())) {
      setSecret("");
      setError(`${shortAddr(address)} is already in your RaptorX account.`);
      return;
    }
    // hand-off: clear the box now; the key only exists in this call
    setSecret("");
    setImporting(true);
    onBusy(true);
    try {
      const w = await importWallet({ privateKey });
      setImported(w.address as `0x${string}`);
      onImported(w.address as `0x${string}`);
    } catch (e) {
      const text = errorText(e);
      setError(
        `Privy couldn't import the wallet${
          text && !text.toLowerCase().includes(privateKey.slice(2).toLowerCase()) ? `: ${text}` : "."
        } Enter it again to retry.`,
      );
    } finally {
      setImporting(false);
      onBusy(false);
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
            disabled={importing || !!blocked || !secret.trim()}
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
            your account. Pick it under Wallet in Deposit, Withdraw or Export.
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
                  setSecret("");
                  setError(null);
                }}
                disabled={importing}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="rx-field">
            <label className="rx-label" htmlFor="cw-secret">
              {label}
            </label>
            <textarea
              id="cw-secret"
              className="cw-textarea"
              rows={3}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={
                kind === "phrase"
                  ? "Enter your 12 or 24 words, separated by spaces"
                  : "Paste the private key (64 characters, with or without 0x)"
              }
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={importing}
              data-1p-ignore
              data-lpignore="true"
            />
            <span className="rx-help">
              RaptorX never stores your {kind === "phrase" ? "phrase" : "key"} or sends it to its
              servers. Never share it with anyone.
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
  const { exportWallet } = usePrivy();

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
      await exportWallet({ address: wallet.address });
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
