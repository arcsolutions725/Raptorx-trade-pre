"use client";

/**
 * Presentation for the Account popup and My orders and positions (prototype design/js/shell.js
 * `account:` view and design/orders.html): the modal shell (centred dialog, bottom sheet on phones),
 * the profile hero, the links to the account pages (Portfolio, My orders and positions, Trade
 * history, Report history) and the key-value list.
 * Everything here takes props only; AccountModal and MarketInfoModal own the data and actions.
 * Styles: styles/pages/account.css (scoped under .rx-acct, the portal root).
 */

import "@/styles/pages/account.css";
// tier badge, pill and climb bar styles (shared with Daily missions and the Leaderboard)
import "@/styles/pages/rewards.css";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import Image from "next/image";
import clsx from "clsx";
import Link from "next/link";
import { ArrowRight, Check, Clock, Copy, FileText, List, Pencil, Share2, Wallet, X } from "lucide-react";
import { TierBadge, tierOf } from "@/components/rewards/tiers";
import { ACCOUNT_HUB, TRADE_HISTORY_HREF } from "@/lib/appRoutes";
import { useXLogin } from "@/components/providers/XLoginProvider";
import { XLogo } from "@/components/ui/XLogo";
import { followersLabel } from "@/lib/x/profile";

/* ---------------- modal shell ---------------- */

type AcctModalProps = {
  /** id of the heading that names the dialog */
  labelledBy: string;
  /** "rw": reward family (Account, Daily missions, Leaderboard: warm aura); "orders": wide orders
   *  dialog; "plain": the standard 480px dialog (Deposit and withdraw, Log in, Paywall, Terms) */
  variant: "rw" | "orders" | "plain";
  /** The dialog box. Callers use it for their click-outside handling. */
  modalRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  /** 720px dialog (full leaderboard, Terms of service). Phones are a bottom sheet either way. */
  wide?: boolean;
  /** Stacking order of the portal root (default 80, from account.css) for dialogs that must sit above other overlays. */
  zIndex?: number;
  /** Clicking the scrim calls this (for dialogs that close on a backdrop click). */
  onScrimClick?: () => void;
};

const noopSubscribe = () => () => {};

/** Portal to <body>: a scrim plus the dialog. Locks page scroll and restores focus on close. */
export function AcctModal({
  labelledBy,
  variant,
  modalRef,
  children,
  wide = false,
  zIndex,
  onScrimClick,
}: AcctModalProps) {
  const lastFocus = useRef<Element | null>(null);
  // false on the server and while hydrating (no <body> portal there), true for client renders
  const isClient = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );

  useEffect(() => {
    if (!isClient) return;
    lastFocus.current = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modalRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = prevOverflow;
      const el = lastFocus.current;
      if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true });
    };
  }, [isClient, modalRef]);

  if (!isClient) return null;

  return createPortal(
    <div className="rx-acct" style={zIndex != null ? { zIndex } : undefined}>
      <div className="acct-scrim" aria-hidden="true" onClick={onScrimClick} />
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={clsx(
          "acct-modal",
          variant === "rw" && "acct-modal--rw",
          variant === "orders" && "acct-modal--orders",
          wide && "acct-modal--wide",
        )}
      >
        {variant === "rw" ? (
          <div className="acct-aura" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
        ) : null}
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function AcctModalHead({
  id,
  title,
  eyebrow,
  description,
  onClose,
  lead,
  closeLabel = "Close",
}: {
  id: string;
  title: string;
  eyebrow?: string;
  description?: string;
  onClose: () => void;
  /** Optional mark before the title (logo chip, venue icon). */
  lead?: ReactNode;
  closeLabel?: string;
}) {
  return (
    <div className="acct-modal__head">
      {lead ? <span className="acct-modal__lead">{lead}</span> : null}
      <div className="min-w-0">
        {eyebrow ? <span className="rx-eyebrow">{eyebrow}</span> : null}
        <h2 id={id}>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      <button
        type="button"
        className="rx-icon-btn rx-icon-btn--s"
        onClick={onClose}
        aria-label={closeLabel}
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Empty / error / sign-in note for a popup body: icon tile, title, text and an optional action. */
export function AcctEmpty({
  icon,
  title,
  children,
  tone = "gold",
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  tone?: "gold" | "error";
  action?: ReactNode;
}) {
  return (
    <div className="o-empty">
      <span
        className={clsx("o-empty__ico", tone === "error" && "is-error")}
        aria-hidden="true"
      >
        {icon}
      </span>
      <b>{title}</b>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

/** Underlined view tabs (rx-tabs). */
export function AcctTabs<T extends string>({
  tabs,
  active,
  onChange,
  label,
  idPrefix,
}: {
  tabs: readonly (readonly [T, ReactNode])[];
  active: T;
  onChange: (tab: T) => void;
  label: string;
  idPrefix: string;
}) {
  return (
    <div className="rx-tabs" role="tablist" aria-label={label}>
      {tabs.map(([key, text]) => (
        <button
          key={key}
          id={`${idPrefix}-tab-${key}`}
          type="button"
          role="tab"
          aria-selected={active === key}
          className={clsx("rx-tab", active === key && "is-active")}
          onClick={() => onChange(key)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/* ---------------- avatar ---------------- */

const ANIMALS = [
  "giraffe",
  "panda",
  "dragon",
  "falcon",
  "bear",
  "fox",
  "raven",
  "zebra",
  "eagle",
  "shark",
  "wolf",
  "tiger",
] as const;

/** Avatar art from the animal in the username ("Raven8413" → raven); other names get a stable pick. */
export function animalAvatarSrc(username: string): string {
  const lower = username.toLowerCase();
  const named = ANIMALS.find((a) => lower.startsWith(a));
  if (named) return `/images/avatars/${named}.webp`;
  let h = 0;
  for (const c of username) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `/images/avatars/${ANIMALS[h % ANIMALS.length]}.webp`;
}

/** The picture the user uploaded, else their X profile picture (log in with X / Connect X), else the animal avatar. */
export function userAvatarSrc(user: { username: string; avatarUrl?: string | null; xAvatarUrl?: string | null }): string {
  return user.avatarUrl || user.xAvatarUrl || animalAvatarSrc(user.username);
}

/** "@handle · 5.2K followers" with the X mark, linking to the X profile. */
export function XAccountLine({
  handle,
  followers,
  hideHandle,
  className,
}: {
  handle: string;
  followers?: number | null;
  /** Only the follower count (the name above already is the handle). Nothing when the count is unknown. */
  hideHandle?: boolean;
  className?: string;
}) {
  const label = followersLabel(followers);
  if (hideHandle && !label) return null;
  return (
    <a
      className={clsx("rx-xline", className)}
      href={`https://x.com/${encodeURIComponent(handle)}`}
      target="_blank"
      rel="noopener noreferrer"
      title={`@${handle} on X`}
      aria-label={`@${handle} on X${label ? `, ${label}` : ""}`}
    >
      <XLogo size={11} />
      {hideHandle ? null : <span className="rx-xline__h">@{handle}</span>}
      {label ? <span className="rx-xline__f">{hideHandle ? label : `· ${label}`}</span> : null}
    </a>
  );
}

/** For accounts without X: link it, so the handle, picture and followers show on the profile and leaderboard. */
export function ConnectXButton() {
  const xLogin = useXLogin();
  const [starting, setStarting] = useState(false);
  if (!xLogin) return null;
  return (
    <button
      type="button"
      className="rx-btn rx-btn--secondary rx-btn--block ac-link"
      disabled={starting || xLogin.busy}
      aria-busy={starting || undefined}
      onClick={async () => {
        setStarting(true);
        try {
          await xLogin.linkX(); // leaves for X and comes back linked
        } catch {
          setStarting(false);
        }
      }}
    >
      <span>
        <XLogo size={14} />
        Connect X: show your followers on the leaderboard
      </span>
      {starting ? <span className="rx-spin" aria-hidden="true" /> : <ArrowRight className="size-3.5" aria-hidden="true" />}
    </button>
  );
}

/* ---------------- profile ---------------- */

/** Avatar with the tier badge, name, tier pill and rank, points (design account `ac-hero`). */
export function ProfileHero({
  username,
  points,
  rank,
  avatarUrl,
  ownAvatarUrl,
  x,
  onEdit,
}: {
  username: string;
  points: number;
  /** Leaderboard rank; left out while loading or when the user has no points yet. */
  rank?: number | null;
  /** The X profile picture; the animal avatar otherwise. */
  avatarUrl?: string | null;
  /** The picture the user uploaded: shown before the X one. */
  ownAvatarUrl?: string | null;
  /** The linked X account: handle and follower count (null while unknown). */
  x?: { username: string | null; followers: number | null } | null;
  /** "Edit profile": name, picture and X account. */
  onEdit?: () => void;
}) {
  const tier = tierOf(points);
  return (
    <div className="ac-hero acct-in">
      {onEdit ? (
        <button type="button" className="rx-icon-btn rx-icon-btn--s ac-hero__edit" onClick={onEdit} aria-label="Edit profile" title="Edit profile">
          <Pencil className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
      <span className="ac-av">
        <Image
          src={userAvatarSrc({ username, avatarUrl: ownAvatarUrl, xAvatarUrl: avatarUrl })}
          alt=""
          width={84}
          height={84}
        />
        <TierBadge tier={tier} size={30} decorative />
      </span>
      <div className="ac-hero__t">
        <span className="ac-hero__name">{username}</span>
        {x?.username ? <XAccountLine handle={x.username} followers={x.followers} /> : null}
        <div className="ac-hero__row">
          <span className="rw-tier">
            <TierBadge tier={tier} size={15} decorative />
            {tier.name}
          </span>
          {rank ? (
            <span className="rx-small rx-num">Rank #{rank.toLocaleString("en-US")}</span>
          ) : null}
        </div>
        <span className="ac-hero__pts">{points.toLocaleString()} points</span>
      </div>
    </div>
  );
}

/** One account link (design/js/shell.js `account:` view): icon + label left, arrow right. */
function AccountLink({
  href,
  icon,
  label,
  onNavigate,
}: {
  href: string;
  icon: ReactNode;
  label: string;
  onNavigate?: () => void;
}) {
  return (
    <Link href={href} className="rx-btn rx-btn--secondary rx-btn--block ac-link" onClick={onNavigate}>
      <span>
        {icon}
        {label}
      </span>
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </Link>
  );
}

/** "Portfolio and PNL" (design/js/shell.js, FEATURES.portfolio): opens /portfolio. */
export function PortfolioLink({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <AccountLink
      href={ACCOUNT_HUB.portfolio}
      icon={<Wallet className="size-[15px]" aria-hidden="true" />}
      label="Portfolio and PNL"
      onNavigate={onNavigate}
    />
  );
}

/** Tabs of the My orders popup that other callers (Header) can open it on. */
export type OrdersTabKey = "positions" | "trades";

/** The account section's other pages: "Referrals and earnings" (designer PR #7), "My orders and
 *  positions", "Trade history" (the orders page: buys and sells on Base, every other venue is one
 *  click away there) and "Report history". `onNavigate` closes the popup. */
export function ProfileLinks({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <>
      <AccountLink
        href={ACCOUNT_HUB.referrals}
        icon={<Share2 className="size-[15px]" aria-hidden="true" />}
        label="Referrals and earnings"
        onNavigate={onNavigate}
      />
      <AccountLink
        href={ACCOUNT_HUB.orders}
        icon={<List className="size-[15px]" aria-hidden="true" />}
        label="My orders and positions"
        onNavigate={onNavigate}
      />
      <AccountLink
        href={TRADE_HISTORY_HREF}
        icon={<Clock className="size-[15px]" aria-hidden="true" />}
        label="Trade history"
        onNavigate={onNavigate}
      />
      <AccountLink
        href={ACCOUNT_HUB.history}
        icon={<FileText className="size-[15px]" aria-hidden="true" />}
        label="Report history"
        onNavigate={onNavigate}
      />
    </>
  );
}

export const truncateAddress = (address: string) => {
  if (!address || address.length <= 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
};

export function CopyIconButton({
  done,
  onClick,
  label,
}: {
  done: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx("acct-copy", done && "is-done")}
      title={done ? "Copied" : "Copy address"}
      aria-label={done ? "Copied" : label}
    >
      {done ? (
        <Check className="size-[13px]" aria-hidden="true" />
      ) : (
        <Copy className="size-[13px]" aria-hidden="true" />
      )}
    </button>
  );
}

/** Username, the one Base wallet, email and member-since date. */
export function ProfileDetails({
  username,
  baseWallet,
  email,
  memberSince,
  copied,
  onCopyWallet,
}: {
  username: string;
  baseWallet?: string | null;
  email?: string | null;
  memberSince: string;
  copied: boolean;
  onCopyWallet: () => void;
}) {
  return (
    <dl className="rx-flat acct-kv">
      <div className="acct-kv__row">
        <dt>Username</dt>
        <dd>{username}</dd>
      </div>
      <div className="acct-kv__row">
        <dt>Base wallet</dt>
        <dd className={baseWallet ? "rx-num" : undefined}>
          {baseWallet ? (
            <>
              <span title={baseWallet}>{truncateAddress(baseWallet)}</span>
              <CopyIconButton
                done={copied}
                onClick={onCopyWallet}
                label="Copy Base wallet address"
              />
            </>
          ) : (
            <span className="text-rx-text-3">Not connected</span>
          )}
        </dd>
      </div>
      <div className="acct-kv__row">
        <dt>Email</dt>
        <dd>
          {email || <span className="text-rx-text-3">Not provided</span>}
        </dd>
      </div>
      <div className="acct-kv__row">
        <dt>Member since</dt>
        <dd className="rx-num">{memberSince}</dd>
      </div>
    </dl>
  );
}

/** Centred spinner for the popup body. */
export function AcctLoading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="o-loading" role="status">
      <span className="rx-spin" aria-hidden="true" />
      <span>{label}…</span>
    </div>
  );
}
