"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePrivy } from "@privy-io/react-auth";
import { Check, Copy, Info, Share2, Users, Wallet, X } from "lucide-react";
import { showErrorNotification, showSuccessNotification } from "@/components/ui/notification";
import { animalAvatarSrc } from "@/components/ui/modal/accountUi";
import { TelegramIcon, XLogoIcon, telegramShareUrl, xPostUrl } from "@/components/ui/brandIcons";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { useReferrals, useSetReferralCode } from "@/hooks/useReferrals";
import type { ReferralsSummary, ReferredTrader } from "@/lib/contracts/referrals";
import {
  REFERRAL_CODE_RE,
  REFERRAL_PROGRAM,
  REFERRED_STATUS_LABEL,
  tierFor,
  type ReferredStatus,
} from "@/lib/referrals/program";
import { HubShell, HubSignedOut } from "./HubShell";
import { usePortfolioUser } from "./usePortfolioData";
import "@/styles/pages/referrals.css";

/**
 * Referrals (designer PR #7, design/referrals.html + js/referrals.js): earnings to claim with the daily
 * chart, the invite link and code (with Edit code), share buttons, stats, referred traders and payouts,
 * and how it works. In the account section as its own tab.
 *
 * Real data only (owner, 2026-12-07): the link, the traders who joined with it, their swaps and fees.
 * Earnings, Claim, payouts and tiers show $0 and "start soon" until the program's rules are set
 * (lib/referrals/program.ts); the designer's 20–35% tiers and $10 minimum were example values.
 */

const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const big = (n: number) =>
  n >= 1e6
    ? `$${(n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}M`
    : n >= 1e3
      ? `$${(n / 1e3).toLocaleString("en-US", { maximumFractionDigits: 1 })}K`
      : usd(n);
const dateText = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

type Filter = "all" | Exclude<ReferredStatus, "inactive">;
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "new", label: "No trades yet" },
];
const RANGES = [7, 30, 90] as const;

async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    showSuccessNotification(done);
  } catch {
    showErrorNotification("Couldn't copy", "Select the text and copy it instead.");
  }
}

export default function ReferralsPageView() {
  const { authenticated, privyAuth, ready } = usePortfolioUser();
  const { login } = usePrivy();
  // referrals belong to a RaptorX (Privy) account: a Phantom-only session has to log in, as on Portfolio
  const signedOut = ready && (!authenticated || !privyAuth);
  const { data, isLoading, isError, error, refetch, isFetching } = useReferrals({ enabled: !signedOut });
  const [editing, setEditing] = useState(false);

  const loading = !signedOut && !data && (isLoading || !ready);
  const link = data?.link ?? null;

  return (
    <HubShell
      active="referrals"
      crumb={{ href: "/base", label: "RexScreener" }}
      current="Referrals"
      busy={loading}
      overlay={
        editing && data ? <EditCodeDialog current={data.code ?? ""} onClose={() => setEditing(false)} /> : null
      }
    >
      <div className="page-head">
        <div className="page-head__title">
          <span className="rx-eyebrow">Account</span>
          <h1 className="pf-h1">Referrals</h1>
          <p className="pf-lede">
            {REFERRAL_PROGRAM.earningsLive
              ? "Invite traders to RaptorX and earn a share of the trading fees they pay, for as long as they trade."
              : "Invite traders to RaptorX and see who joins with your link and how much they trade. Referral earnings start soon."}
          </p>
        </div>
        {!signedOut ? (
          <div className="pf-tools rf-tools">
            <a className="rx-btn rx-btn--secondary" href="#rfHow">
              <Info className="size-3.5" aria-hidden="true" />
              How it works
            </a>
            <button
              className="rx-btn rx-btn--primary"
              type="button"
              disabled={!link}
              onClick={() => link && void copyText(link, "Referral link copied")}
            >
              <Share2 className="size-3.5" aria-hidden="true" />
              Copy invite link
            </button>
          </div>
        ) : null}
      </div>

      {signedOut ? (
        <HubSignedOut
          id="rfSignedOut"
          icon={<Users className="size-7 text-rx-gold" aria-hidden="true" />}
          title="Log in to see your referrals"
          onLogin={() => (authenticated ? login() : requestShellAction("account"))}
        >
          Your invite link, the traders who joined with it and how much they trade.
        </HubSignedOut>
      ) : isError && !data ? (
        <section className="rx-raised pf-empty" role="alert">
          <h2 className="pf-h2">Couldn&apos;t load your referrals</h2>
          <p>{error?.message || "Try again in a moment."}</p>
          <button className="rx-btn rx-btn--secondary" type="button" onClick={() => void refetch()} disabled={isFetching}>
            Try again
          </button>
        </section>
      ) : !data ? (
        <div className="hub-wait" role="status">
          <span className="rx-spin" aria-hidden="true" />
          Loading your referrals
        </div>
      ) : (
        <ReferralsBody data={data} onEditCode={() => setEditing(true)} />
      )}
    </HubShell>
  );
}

function ReferralsBody({ data, onEditCode }: { data: ReferralsSummary; onEditCode: () => void }) {
  const { earnings } = data;
  const live = earnings.live;
  const tier = tierFor(data.activeTraders);
  const tiers = REFERRAL_PROGRAM.tiers;
  const min = earnings.minClaimUsd;
  const canClaim = live && min != null && earnings.claimableUsd >= min;

  const shareText = data.link ? `I trade crypto and prediction markets on RaptorX. Join me: ${data.link}` : "";

  return (
    <>
      <section className="rf-top">
        <div className="rx-raised rf-earn" aria-labelledby="rfEarnLbl">
          <div className="rf-earn__head">
            <div>
              <span className="pf-k" id="rfEarnLbl">
                Ready to claim
              </span>
              <div className="rf-claimable rx-num">{usd(earnings.claimableUsd)}</div>
              <div className="rf-earn__sub">
                {live ? (
                  <>
                    <span>
                      Total earned <b className="rx-num">{usd(earnings.earnedUsd)}</b>
                    </span>
                    <span>
                      Paid out <b className="rx-num">{usd(earnings.paidUsd)}</b>
                    </span>
                  </>
                ) : (
                  <span>
                    Referral earnings start soon. Until then this stays at $0, and the traders you invite already
                    show below.
                  </span>
                )}
              </div>
            </div>
            <div className="rf-claim">
              <button
                className="rx-btn rx-btn--primary rx-btn--l"
                type="button"
                aria-disabled={!canClaim}
                disabled={!canClaim}
              >
                {canClaim ? `Claim ${usd(earnings.claimableUsd)}` : "Claim"}
              </button>
              <span className="rx-help">
                {!live
                  ? "Claiming opens when referral earnings start."
                  : min != null && earnings.claimableUsd < min
                    ? `You can claim from ${usd(min)}.`
                    : "Paid in USDC to your RaptorX Base wallet."}
              </span>
            </div>
          </div>
          <EarningsChart daily={earnings.daily} />
        </div>

        <div className="rf-side">
          <div className="rx-raised rf-link">
            <div className="rf-link__head">
              <h2 className="pf-h2">Your invite link</h2>
              <span className="rx-badge rx-badge--gold">
                {live && tier ? `${tier.sharePct}% of fees` : "Earnings soon"}
              </span>
            </div>
            {data.link && data.code ? (
              <>
                <div className="rx-input rf-link__input">
                  <input
                    className="rx-num"
                    readOnly
                    value={data.link}
                    aria-label="Referral link"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <button
                    className="rx-btn rx-btn--secondary rx-btn--s"
                    type="button"
                    onClick={() => void copyText(data.link!, "Referral link copied")}
                  >
                    Copy
                  </button>
                </div>
                <div className="rf-code">
                  <span className="rx-help">Code</span>
                  <b className="rx-num">{data.code}</b>
                  <button
                    className="rf-copy"
                    type="button"
                    aria-label="Copy code"
                    onClick={() => void copyText(data.code!, "Referral code copied")}
                  >
                    <Copy className="size-[13px]" aria-hidden="true" />
                  </button>
                  <button className="rf-code__edit" type="button" onClick={onEditCode}>
                    Edit code
                  </button>
                </div>
                <div className="rf-share">
                  <a className="rx-btn rx-btn--secondary rx-btn--s" href={xPostUrl(shareText)} target="_blank" rel="noopener noreferrer">
                    <XLogoIcon size={13} />
                    Post on X
                  </a>
                  <a
                    className="rx-btn rx-btn--secondary rx-btn--s"
                    href={telegramShareUrl(data.link, "Trade with me on RaptorX")}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <TelegramIcon size={13} />
                    Telegram
                  </a>
                  <Link className="rx-btn rx-btn--secondary rx-btn--s" href="/portfolio#share">
                    <Share2 className="size-[13px]" aria-hidden="true" />
                    PNL card
                  </Link>
                </div>
              </>
            ) : (
              <p className="rx-help m-0">Your invite link isn&apos;t ready yet. Reload the page in a moment.</p>
            )}
          </div>

          {tiers.length > 0 && tier ? <TierCard active={data.activeTraders} /> : <TierSoon active={data.activeTraders} />}
        </div>
      </section>

      <dl className="rf-stats">
        <div className="rx-raised">
          <dt>Invited</dt>
          <dd className="rx-num">{data.invited.toLocaleString("en-US")}</dd>
          <small>Signed up with your link</small>
        </div>
        <div className="rx-raised">
          <dt>Active traders</dt>
          <dd className="rx-num">{data.activeTraders.toLocaleString("en-US")}</dd>
          <small>Traded in the last 30 days</small>
        </div>
        <div className="rx-raised">
          <dt>Their volume</dt>
          <dd className="rx-num">{big(data.volume30dUsd)}</dd>
          <small>Exchange swaps, last 30 days</small>
        </div>
        {live && tier ? (
          <div className="rx-raised">
            <dt>Your share</dt>
            <dd className="rx-num">{tier.sharePct}%</dd>
            <small>Of the fees they pay</small>
          </div>
        ) : (
          <div className="rx-raised">
            <dt>Fees they paid</dt>
            <dd className="rx-num">{usd(data.fees30dUsd)}</dd>
            <small>Last 30 days</small>
          </div>
        )}
      </dl>

      <ReferralsBoard data={data} />

      <section className="rf-how" id="rfHow" aria-labelledby="rfHowTitle">
        <h2 className="pf-h2" id="rfHowTitle">
          How referrals work
        </h2>
        <ol className="rf-steps">
          <li className="rx-raised">
            <span className="rf-steps__n rx-num">1</span>
            <b>Share your link</b>
            <p>Send your invite link or code. Anyone who signs up with it is linked to you.</p>
          </li>
          <li className="rx-raised">
            <span className="rf-steps__n rx-num">2</span>
            <b>They trade on RaptorX</b>
            <p>Their swaps on the Exchange show here, with their volume and the fees they pay.</p>
          </li>
          <li className="rx-raised">
            <span className="rf-steps__n rx-num">3</span>
            <b>You earn from their fees</b>
            <p>
              {live
                ? `A share of every fee they pay, rising with your tier.${min != null ? ` Claim any time from ${usd(min)}.` : ""}`
                : "A share of the fees they pay. Referral earnings start soon, and the rates will show here first."}
            </p>
          </li>
        </ol>
        {tiers.length > 0 ? <TierTable active={data.activeTraders} /> : null}
      </section>
    </>
  );
}

/* ---------- daily earnings chart ---------- */

function EarningsChart({ daily }: { daily: { day: string; usd: number }[] }) {
  const [range, setRange] = useState<(typeof RANGES)[number]>(30);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 700, h: 200 });
  const [hot, setHot] = useState<number | null>(null);
  const gradId = useId().replace(/:/g, "");

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth || 700, h: el.clientHeight || 200 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const days = useMemo(() => {
    const byDay = new Map(daily.map((d) => [d.day, d.usd]));
    const today = new Date();
    return Array.from({ length: range }, (_, i) => {
      const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (range - 1 - i)));
      const key = d.toISOString().slice(0, 10);
      return {
        usd: byDay.get(key) ?? 0,
        label: d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
      };
    });
  }, [daily, range]);

  const total = days.reduce((a, d) => a + d.usd, 0);
  const empty = total <= 0;
  const { w: W, h: H } = size;
  const padB = 24;
  const padT = 10;
  const n = days.length;
  const gap = n > 40 ? 1 : 3;
  const bw = Math.max(1, (W - gap * (n - 1)) / n);
  const max = Math.max(...days.map((d) => d.usd), 1);
  const tickAt = [0, Math.floor(n / 2), n - 1];

  return (
    <>
      <div className="rf-chart__head">
        <span className="pf-k">Daily earnings</span>
        <div className="rx-seg" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button
              key={r}
              className={`rx-seg__item${range === r ? " is-active" : ""}`}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
            >
              {r}D
            </button>
          ))}
        </div>
      </div>
      <div
        className="rf-chart"
        ref={box}
        role="img"
        aria-label={empty ? "No referral earnings yet" : `Referral earnings over the last ${n} days, ${usd(total)} in total`}
      >
        <svg
          width={W}
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          aria-hidden="true"
          onPointerMove={
            empty
              ? undefined
              : (e) => {
                  const rc = e.currentTarget.getBoundingClientRect();
                  setHot(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - rc.left) / (bw + gap)))));
                }
          }
          onPointerLeave={() => setHot(null)}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#FFD15C" />
              <stop offset="1" stopColor="#B88A2A" />
            </linearGradient>
          </defs>
          <line x1="0" x2={W} y1={H - padB} y2={H - padB} className="pf-grid" />
          <g fill={`url(#${gradId})`}>
            {days.map((d, i) => {
              const h = d.usd > 0 ? Math.max(2, (d.usd / max) * (H - padT - padB)) : 0;
              return (
                <rect
                  key={i}
                  x={(i * (bw + gap)).toFixed(1)}
                  y={(H - padB - h).toFixed(1)}
                  width={bw.toFixed(1)}
                  height={h.toFixed(1)}
                  rx={Math.min(3, bw / 2)}
                  className={hot === i ? "is-hot" : undefined}
                />
              );
            })}
          </g>
          {tickAt.map((i, k) => (
            <text
              key={k}
              x={k === 0 ? 0 : k === 2 ? W : i * (bw + gap) + bw / 2}
              y={H - 6}
              textAnchor={k === 0 ? "start" : k === 2 ? "end" : "middle"}
              className="pf-tick"
            >
              {days[i]?.label}
            </text>
          ))}
        </svg>
        {hot != null && !empty ? (
          <div className="pf-tip" style={{ left: Math.min(W - 150, Math.max(0, hot * (bw + gap) - 60)), top: 0 }}>
            <b className="rx-num">{usd(days[hot].usd)}</b>
            <span>{days[hot].label}</span>
          </div>
        ) : null}
        {empty ? <p className="rf-chart__empty">No earnings yet</p> : null}
      </div>
    </>
  );
}

/* ---------- referred traders and payouts ---------- */

function ReferralsBoard({ data }: { data: ReferralsSummary }) {
  const [tab, setTab] = useState<"traders" | "payouts">("traders");
  const [filter, setFilter] = useState<Filter>("all");
  const panelId = useId();
  const traders = data.traders;
  const rows = traders.filter((t) => filter === "all" || t.status === filter);
  const live = data.earnings.live;

  return (
    <section className="rx-raised board dt rf-board" aria-label="Referred traders and payouts">
      <div className="dt-bar">
        <div className="rx-tabs rf-tabs" role="tablist" aria-label="Show">
          {(
            [
              ["traders", "Referred traders"],
              ["payouts", "Payouts"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              className={`rx-tab${tab === k ? " is-active" : ""}`}
              role="tab"
              type="button"
              aria-selected={tab === k}
              aria-controls={panelId}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "traders" && traders.length > 0 ? (
          <div className="dt-bar__right">
            <div className="rx-seg rf-filter" role="group" aria-label="Trader status">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  className={`rx-seg__item${filter === f.key ? " is-active" : ""}`}
                  type="button"
                  aria-pressed={filter === f.key}
                  onClick={() => setFilter(f.key)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div id={panelId} role="tabpanel">
        {tab === "traders" ? (
          rows.length ? (
            <div className="board__scroll">
              <table className="h-table rf-table">
                <thead>
                  <tr>
                    <th>Trader</th>
                    <th>Joined</th>
                    <th>Status</th>
                    <th>Volume 30D</th>
                    <th>Fees paid 30D</th>
                    <th>You earned</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <TraderRow key={t.username} t={t} />
                  ))}
                </tbody>
              </table>
              <ul className="h-list rc-list" aria-label="Referred traders">
                {rows.map((t) => (
                  <TraderCard key={t.username} t={t} />
                ))}
              </ul>
              {data.invited > traders.length ? (
                <p className="rf-more">
                  Showing the newest {traders.length.toLocaleString("en-US")} of {data.invited.toLocaleString("en-US")}{" "}
                  invited traders.
                </p>
              ) : null}
            </div>
          ) : traders.length ? (
            <div className="rf-empty">
              <Users className="size-[22px] text-rx-gold-hi" aria-hidden="true" />
              <b>No traders here</b>
              <p>Nobody you invited matches this filter right now.</p>
              <button className="rx-btn rx-btn--secondary rx-btn--s" type="button" onClick={() => setFilter("all")}>
                Show all
              </button>
            </div>
          ) : (
            <div className="rf-empty">
              <Share2 className="size-[22px] text-rx-gold-hi" aria-hidden="true" />
              <b>Invite your first trader</b>
              <p>
                {live
                  ? "Share your link. When someone signs up with it, they show up here and you earn from the fees they pay."
                  : "Share your link. When someone signs up with it, they show up here with their trading."}
              </p>
              {data.link ? (
                <button
                  className="rx-btn rx-btn--primary rx-btn--s"
                  type="button"
                  onClick={() => void copyText(data.link!, "Referral link copied")}
                >
                  Copy invite link
                </button>
              ) : null}
            </div>
          )
        ) : data.payouts.length ? (
          <div className="board__scroll">
            <table className="h-table rf-table rf-table--payouts">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Amount</th>
                  <th>Paid to</th>
                  <th>Transaction</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {data.payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="rx-num">{dateText(p.createdAt)}</td>
                    <td className="rx-num pf-strong">
                      {usd(p.amountUsd)} <span className="td-muted">USDC</span>
                    </td>
                    <td>
                      <span className="rf-wallet">
                        <Image src="/images/brands/base.webp" alt="" width={16} height={16} />
                        <span className="rx-num">{`${p.toAddress.slice(0, 6)}…${p.toAddress.slice(-4)}`}</span>
                      </span>
                    </td>
                    <td>
                      {p.txHash ? (
                        <a className="rf-tx rx-num" href={`https://basescan.org/tx/${p.txHash}`} target="_blank" rel="noopener noreferrer">
                          {`${p.txHash.slice(0, 6)}…${p.txHash.slice(-4)}`}
                        </a>
                      ) : (
                        <span className="td-muted">Waiting for confirmation</span>
                      )}
                    </td>
                    <td>
                      <span className={`rx-badge rx-badge--${p.status === "paid" ? "up" : "gold"}`}>
                        {p.status === "paid" ? "Paid" : "Processing"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rf-empty">
            <Wallet className="size-[22px] text-rx-gold-hi" aria-hidden="true" />
            <b>No payouts yet</b>
            <p>
              {live
                ? "When you claim your earnings, each payout shows here with its transaction."
                : "Referral earnings start soon. When you claim them, each payout shows here with its transaction."}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function StatusBadge({ s }: { s: ReferredStatus }) {
  const { label, tone } = REFERRED_STATUS_LABEL[s];
  return <span className={`rx-badge rx-badge--${tone}`}>{label}</span>;
}

const earnedText = (n: number) => (n > 0 ? `+${usd(n)}` : "$0.00");

function TraderRow({ t }: { t: ReferredTrader }) {
  return (
    <tr>
      <td>
        <span className="h-name">
          <Image className="rf-av" src={animalAvatarSrc(t.username)} alt="" width={32} height={32} />
          <span>
            <b>{t.username}</b>
          </span>
        </span>
      </td>
      <td className="rx-num td-muted">{dateText(t.joinedAt)}</td>
      <td>
        <StatusBadge s={t.status} />
      </td>
      <td className="rx-num">{t.volume30dUsd ? big(t.volume30dUsd) : "—"}</td>
      <td className="rx-num td-muted">{t.fees30dUsd ? usd(t.fees30dUsd) : "—"}</td>
      <td className={`rx-num ${t.earnedUsd > 0 ? "up pf-strong" : "td-muted"}`}>{earnedText(t.earnedUsd)}</td>
    </tr>
  );
}

function TraderCard({ t }: { t: ReferredTrader }) {
  return (
    <li className="rc">
      <div className="rc__head">
        <span className="h-name rc__name">
          <Image className="rf-av" src={animalAvatarSrc(t.username)} alt="" width={40} height={40} />
          <span>
            <b>{t.username}</b>
            <small>Joined {dateText(t.joinedAt)}</small>
          </span>
        </span>
        <StatusBadge s={t.status} />
      </div>
      <dl className="rc__stats">
        <div>
          <dt>Volume 30D</dt>
          <dd className="rx-num">{t.volume30dUsd ? big(t.volume30dUsd) : "—"}</dd>
        </div>
        <div>
          <dt>Fees 30D</dt>
          <dd className="rx-num">{t.fees30dUsd ? usd(t.fees30dUsd) : "—"}</dd>
        </div>
        <div>
          <dt>You earned</dt>
          <dd className={`rx-num${t.earnedUsd > 0 ? " up" : ""}`}>{earnedText(t.earnedUsd)}</dd>
        </div>
      </dl>
    </li>
  );
}

/* ---------- tiers (only once the program has them) ---------- */

/** The design's tier card before the program has tiers: no names, rates or targets, just the active traders. */
function TierSoon({ active }: { active: number }) {
  return (
    <div className="rx-raised rf-tier rf-tier--soon">
      <div className="rf-tier__head">
        <span className="rf-tier__dot" style={{ "--c": "#C9C6C0" } as CSSProperties} />
        <div>
          <span className="pf-k">Referral tier</span>
          <b>Starts with referral earnings</b>
        </div>
      </div>
      <p className="rf-tier__next">
        Tiers and your share of the fees are set when referral earnings start. Right now you have{" "}
        <b className="rx-num">{active.toLocaleString("en-US")}</b> active {active === 1 ? "trader" : "traders"} from
        the last 30 days.
      </p>
    </div>
  );
}

function TierCard({ active }: { active: number }) {
  const tiers = REFERRAL_PROGRAM.tiers;
  const tier = tierFor(active);
  if (!tier) return null;
  const next = tiers[tiers.indexOf(tier) + 1];
  const pct = next ? Math.round(((active - tier.minActive) / (next.minActive - tier.minActive)) * 100) : 100;
  return (
    <div className="rx-raised rf-tier">
      <div className="rf-tier__head">
        <span className="rf-tier__dot" style={{ "--c": tier.color } as CSSProperties} />
        <div>
          <span className="pf-k">Referral tier</span>
          <b>
            {tier.name} · {tier.sharePct}% of fees
          </b>
        </div>
      </div>
      <div className="rx-bar rf-tier__bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="rf-tier__next">
        {next ? (
          <>
            <b className="rx-num">{next.minActive - active}</b> more active traders to <b>{next.name}</b> and{" "}
            {next.sharePct}% of fees
          </>
        ) : (
          "Top tier reached"
        )}
      </p>
      <ol className="rf-ladder">
        {tiers.map((t) => (
          <li
            key={t.name}
            className={t === tier ? "is-on" : active >= t.minActive ? "is-done" : undefined}
            style={{ "--c": t.color } as CSSProperties}
          >
            <i />
            <b>{t.name}</b>
            <span className="rx-num">{t.sharePct}%</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function TierTable({ active }: { active: number }) {
  const tiers = REFERRAL_PROGRAM.tiers;
  const tier = tierFor(active);
  return (
    <div className="board__scroll">
      <table className="h-table rf-tiers">
        <thead>
          <tr>
            <th>Tier</th>
            <th>Active traders</th>
            <th>Your share of their fees</th>
          </tr>
        </thead>
        <tbody>
          {tiers.map((t, i) => (
            <tr key={t.name} className={t === tier ? "is-you" : undefined}>
              <td>
                <span className="rf-tname">
                  <i style={{ "--c": t.color } as CSSProperties} />
                  {t.name}
                  {t === tier ? <span className="rx-badge rx-badge--gold">You</span> : null}
                </span>
              </td>
              <td className="rx-num">{tiers[i + 1] ? `${t.minActive}–${tiers[i + 1].minActive - 1}` : `${t.minActive}+`}</td>
              <td className="rx-num pf-strong">{t.sharePct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Edit code ---------- */

function EditCodeDialog({ current, onClose }: { current: string; onClose: () => void }) {
  const [value, setValue] = useState(current.toLowerCase());
  const [err, setErr] = useState<string | null>(null);
  const save = useSetReferralCode();
  const input = useRef<HTMLInputElement>(null);
  const lastFocus = useRef<Element | null>(null);
  const titleId = useId();
  const helpId = useId();

  const close = useCallback(() => {
    if (save.isPending) return;
    onClose();
  }, [onClose, save.isPending]);

  useEffect(() => {
    lastFocus.current = document.activeElement;
    input.current?.focus();
    input.current?.select();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
      (lastFocus.current as HTMLElement | null)?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  const submit = async () => {
    const v = value.trim();
    if (!REFERRAL_CODE_RE.test(v)) {
      setErr("Use 4–16 letters or numbers, no spaces.");
      input.current?.focus();
      return;
    }
    if (v.toUpperCase() === current) {
      onClose();
      return;
    }
    try {
      await save.mutateAsync(v);
      showSuccessNotification("Referral code updated", "Your old link keeps working.");
      onClose();
    } catch (e) {
      const fields = (e as { fields?: Record<string, string> }).fields;
      setErr(fields?.code ?? (e instanceof Error ? e.message : "Couldn't save your code. Try again."));
    }
  };

  return (
    <div className="rx-pf rf-dlg">
      <div className="rf-dlg__scrim" onClick={close} aria-hidden="true" />
      <form
        className="rx-raised rf-dlg__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="rf-dlg__head">
          <h2 className="pf-h2" id={titleId}>
            Edit your code
          </h2>
          <button className="rx-icon-btn" type="button" aria-label="Close" onClick={close}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        <p className="rx-small rf-dlg__p">Pick something short and easy to say. Your old link keeps working.</p>
        <div className="rx-field">
          <label className="rx-label" htmlFor="rfCodeIn">
            Referral code
          </label>
          <div className="rx-input">
            <span className="td-muted rx-num rf-dlg__pre">?referralcode=</span>
            <input
              id="rfCodeIn"
              ref={input}
              className="rx-num"
              maxLength={16}
              value={value}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-invalid={err ? true : undefined}
              aria-describedby={helpId}
              onChange={(e) => {
                setValue(e.target.value);
                if (err) setErr(null);
              }}
            />
          </div>
          <span className={`rx-help${err ? " is-err" : ""}`} id={helpId} role={err ? "alert" : undefined}>
            {err ?? "4–16 letters or numbers."}
          </span>
        </div>
        <div className="rf-dlg__acts">
          <button className="rx-btn rx-btn--secondary" type="button" onClick={close} disabled={save.isPending}>
            Cancel
          </button>
          <button className="rx-btn rx-btn--primary" type="submit" aria-busy={save.isPending || undefined} disabled={save.isPending}>
            {save.isPending ? <span className="rx-spin" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
            Save code
          </button>
        </div>
      </form>
    </div>
  );
}
