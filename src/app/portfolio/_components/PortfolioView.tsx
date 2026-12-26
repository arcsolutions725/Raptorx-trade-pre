"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { getAccessToken, usePrivy } from "@privy-io/react-auth";
import { ArrowRight, ArrowUpFromLine, Check, ChevronDown, Plus, Share, Wallet } from "lucide-react";
import { requestShellAction } from "@/components/ui/layout/shellActions";
import { hrefForScreenerToken } from "@/lib/rexscreenerRoutes";
import { ACCOUNT_HUB, TRADE_HISTORY_HREF } from "@/lib/appRoutes";
import { HubShell, HubSignedOut } from "./HubShell";
import { PORTFOLIO_RANGES, type PortfolioHolding, type PortfolioRange, type PortfolioWallet } from "@/lib/contracts/portfolio";
import { NATIVE_ETH_ADDRESS, WETH_BASE_ADDRESS } from "@/lib/contracts/trading";
import { usePortfolio, usePortfolioHistory } from "@/hooks/trading/usePortfolio";
import { useTradingWallet } from "@/hooks/trading/useTradingWallet";
import { PortfolioChart } from "./PortfolioChart";
import { PnlShareDialog } from "./PnlShareDialog";
import { ALL_WALLETS, amtFmt, fmt, pct, pnlUsd, priceFmt, shortAddr, usd, type SeriesPoint } from "./portfolioMath";
import { usePortfolioUser, walletLogo } from "./usePortfolioData";

const RANGES: readonly PortfolioRange[] = PORTFOLIO_RANGES;
const COLORS = ["#FFC23D", "#5B8CFF", "#45E3A3", "#F5F3F0", "#B48CFF", "#FF8A5C", "#3DD6F5", "#FF7A7A", "#8A8988"];
const DUST_KEY = "rx-pf-dust";

const isEth = (address: string) => address.toLowerCase() === NATIVE_ETH_ADDRESS.toLowerCase();
/** WETH page for native ETH, since the screener lists contracts */
const tokenHref = (address: string) => hrefForScreenerToken("base", isEth(address) ? WETH_BASE_ADDRESS : address);
const NO_WALLETS: PortfolioWallet[] = [];
const NO_HOLDINGS: PortfolioHolding[] = [];

function TokenLogo({ row, size = 36 }: { row: PortfolioHolding; size?: number }) {
  const [broken, setBroken] = useState(false);
  const t = row.token;
  const logo = isEth(t.address) ? "/images/tokens/eth.webp" : t.logoUrl;
  return (
    <span className="rx-avatar rx-avatar--token pf-logo" style={{ width: size, height: size }}>
      {logo && !broken ? (
        <Image src={logo} alt="" width={size} height={size} onError={() => setBroken(true)} />
      ) : (
        <span aria-hidden="true">{t.symbol.slice(0, 2).toUpperCase()}</span>
      )}
      <span className="rx-avatar__chain pf-logo__chain" title="Base">
        <Image src="/images/brands/base.webp" alt="" width={12} height={12} />
      </span>
    </span>
  );
}

function PnlCell({ row }: { row: PortfolioHolding }) {
  if (row.unrealizedPnlUsd == null || row.unrealizedPnlPct == null) {
    return <span className="td-muted" title="Not bought on RaptorX, so there is no cost to compare with">—</span>;
  }
  const cls = row.unrealizedPnlUsd >= 0 ? "up" : "down";
  return (
    <>
      <span className={`rx-num ${cls}`}>{pnlUsd(row.unrealizedPnlUsd)}</span>
      <small className={`rx-num ${cls}`}>{pct(row.unrealizedPnlPct)}</small>
    </>
  );
}

export default function PortfolioView() {
  const { authenticated, privyAuth, ready, user, loading: userLoading } = usePortfolioUser();
  const { linkWallet, login, user: privyUser } = usePrivy();
  const [scope, setScope] = useState<string>(ALL_WALLETS);
  // the server knows the wallets (and makes the RaptorX one for a new account) before it adds them up
  const trading = useTradingWallet();
  const walletsKnown = !!trading.overview || !!trading.error;
  const { data, isLoading, isError, error, refetch, isFetching } = usePortfolio(scope, { enabled: walletsKnown });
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
        const payload = (await res.json()) as { notices?: { status: string }[] };
        if ((payload.notices ?? []).some((item) => item.status === "FILLED")) void refetch();
      } catch {
        // Portfolio still refreshes on its normal interval.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authenticated, refetch]);
  const wallets = data?.wallets ?? NO_WALLETS;

  // a wallet linked or unlinked in Privy changes the list: ask again
  const linkedKey = (privyUser?.linkedAccounts ?? [])
    .map((a) => (a.type === "wallet" ? a.address : ""))
    .filter(Boolean)
    .sort()
    .join(",");
  const lastLinked = useRef(linkedKey);
  const { resync } = trading;
  useEffect(() => {
    if (lastLinked.current === linkedKey) return;
    const first = lastLinked.current === "";
    lastLinked.current = linkedKey;
    if (first || !linkedKey) return;
    void resync()
      .catch(() => undefined)
      .then(() => refetch());
  }, [linkedKey, resync, refetch]);

  const [mode, setMode] = useState<"value" | "pnl">("value");
  const [range, setRange] = useState<PortfolioRange>("30D");
  const [hideDust, setHideDust] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [share, setShare] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(DUST_KEY) === "0") setHideDust(false);
    } catch {
      /* storage blocked */
    }
  }, []);
  const toggleDust = (v: boolean) => {
    setHideDust(v);
    try {
      localStorage.setItem(DUST_KEY, v ? "1" : "0");
    } catch {
      /* storage blocked */
    }
  };

  // a wallet that disappears (unlinked) falls back to All wallets
  useEffect(() => {
    if (scope !== ALL_WALLETS && wallets.length && !wallets.some((w) => w.address === scope)) setScope(ALL_WALLETS);
  }, [wallets, scope]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const rows = data?.holdings ?? NO_HOLDINGS;
  const totals = data?.totals ?? null;
  /** Anything bought or sold on RaptorX: PNL and the share card need it. */
  const traded = !!totals && (totals.investedUsd > 0 || totals.realizedPnlUsd !== 0);

  // /portfolio#share (Referrals page "PNL card", designer PR #7): open Share PNL once the numbers are in
  useEffect(() => {
    if (!traded || typeof window === "undefined" || window.location.hash !== "#share") return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setShare("ALL");
  }, [traded]);

  const history = usePortfolioHistory(scope, range, { enabled: !!data && rows.length > 0 });
  const points = useMemo<SeriesPoint[]>(
    () =>
      (history.data?.points ?? []).flatMap((p) => {
        const v = mode === "value" ? p.valueUsd : p.pnlUsd;
        return v == null ? [] : [{ t: Date.parse(p.t) / 1000, v }];
      }),
    [history.data, mode],
  );
  const valueSince = history.data?.valueSince ?? null;
  const chartNote =
    mode === "pnl"
      ? traded
        ? "Profit and loss of your RaptorX trades (average cost, fees included)."
        : "Buy or sell on RaptorX and your profit and loss shows here."
      : points.length < 2
        ? "RaptorX records your value every hour, starting now. The chart fills in from here."
        : valueSince && Date.parse(valueSince) / 1000 > points[0].t - 3600
          ? `Tracking since ${new Date(valueSince).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.`
          : "Recorded once an hour.";

  const scopeWallet = wallets.find((w) => w.address === scope);
  const scopeLabel = scopeWallet?.label ?? "All wallets";
  const walletName = useCallback(
    (addrs: string[]) =>
      addrs.length > 1
        ? `${addrs.length} wallets`
        : (wallets.find((w) => w.address === addrs[0])?.label ?? "Wallet").replace(" Base wallet", ""),
    [wallets],
  );

  const visible = rows.filter((r) => !hideDust || (r.valueUsd ?? 0) >= 1);
  const top = rows.filter((r) => (r.valueUsd ?? 0) > 0).slice(0, 5);
  const rest = rows.slice(5).reduce((a, r) => a + (r.valueUsd ?? 0), 0);
  const parts: [string, number, string][] = [
    ...top.map((r, i): [string, number, string] => [`$${r.token.symbol}`, r.valueUsd ?? 0, COLORS[i]]),
    ...(rest > 0 ? [["Other", rest, COLORS[8]] as [string, number, string]] : []),
  ];
  const share100 = (v: number | null) => (totals && totals.valueUsd > 0 && v != null ? (v / totals.valueUsd) * 100 : 0);

  // the best open position; with none, today's best mover among the tokens held
  const mover = totals?.best
    ? null
    : [...rows].filter((r) => r.change24hPct != null).sort((a, b) => (b.change24hPct ?? 0) - (a.change24hPct ?? 0))[0];
  const best = totals?.best
    ? { symbol: totals.best.token.symbol, pct: totals.best.pnlPct, since: "since you bought" }
    : mover
      ? { symbol: mover.token.symbol, pct: mover.change24hPct ?? 0, since: "today" }
      : null;
  const noLedger = "Trade on RaptorX to track it";
  const pnlTone = (n: number) => (n >= 0 ? "up" : "down") as "up" | "down";
  const stats: { k: string; v: string; tone: "up" | "down" | ""; sub: string; subUp?: boolean }[] = [
    {
      k: "Total PNL",
      v: traded ? pnlUsd(totals.totalPnlUsd) : "—",
      tone: traded ? pnlTone(totals.totalPnlUsd) : "",
      sub: !traded ? noLedger : totals.totalPnlPct != null ? `${pct(totals.totalPnlPct)} all time` : "From your RaptorX trades",
    },
    {
      k: "Unrealized",
      v: traded ? pnlUsd(totals.unrealizedPnlUsd) : "—",
      tone: traded ? pnlTone(totals.unrealizedPnlUsd) : "",
      sub: "On what you hold now",
    },
    {
      k: "Realized",
      v: traded ? pnlUsd(totals.realizedPnlUsd) : "—",
      tone: traded ? pnlTone(totals.realizedPnlUsd) : "",
      sub: "From closed trades",
    },
    {
      k: "Best performer",
      v: best ? `$${best.symbol}` : "—",
      tone: "",
      sub: best ? `${pct(best.pct)} ${best.since}` : "",
      subUp: best ? best.pct >= 0 : undefined,
    },
  ];

  // the portfolio belongs to a RaptorX (Privy) account: a Phantom-only session has to log in
  const signedOut = ready && (!authenticated || !privyAuth);
  const failed = !data && (isError || (!!trading.error && !trading.overview));
  const loadingAll = !signedOut && !failed && (userLoading || !data || isLoading);
  const empty = !!data && rows.length === 0;

  const acts = (r: PortfolioHolding, big?: boolean) => (
    <div className="h-acts">
      {r.tradable ? (
        <Link className="rx-btn rx-btn--secondary rx-btn--s" href={tokenHref(r.token.address)}>
          Trade
        </Link>
      ) : null}
      <button
        className={big ? "rx-btn rx-btn--secondary rx-btn--s" : "rx-icon-btn panel-ctl"}
        type="button"
        aria-label={`Share PNL for ${r.token.symbol}`}
        title={r.avgCostUsd != null ? "Share PNL" : "Buy it on RaptorX to share its PNL"}
        disabled={r.avgCostUsd == null}
        onClick={() => setShare(r.token.address)}
      >
        <Share className={big ? "size-[15px]" : "size-[13px]"} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <HubShell
      active="portfolio"
      crumb={{ href: "/base", label: "RexScreener" }}
      current="Portfolio"
      busy={loadingAll}
      overlay={
        <PnlShareDialog
          open={share != null}
          initialScope={share ?? "ALL"}
          wallet={scope}
          onClose={() => setShare(null)}
          user={user}
        />
      }
    >
          <div className="page-head">
            <div className="page-head__title">
              <span className="rx-eyebrow">Account</span>
              <h1 className="pf-h1">Portfolio</h1>
              <p className="pf-lede">
                Live holdings on your RaptorX Base wallet and connected wallets, with profit and loss.
              </p>
            </div>
            {!signedOut ? (
              <div className="pf-tools">
                <div className="pf-wallet" ref={menuRef}>
                  <button
                    className="rx-btn rx-btn--secondary"
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    aria-controls="pfWalletMenu"
                    onClick={() => setMenuOpen((v) => !v)}
                    disabled={wallets.length === 0}
                  >
                    <Image src={walletLogo(scopeWallet)} alt="" width={18} height={18} className="pf-wallet__ico" />
                    <span>{scopeLabel}</span>
                    <ChevronDown className="size-3" aria-hidden="true" />
                  </button>
                  {menuOpen ? (
                    <div className="pf-menu" id="pfWalletMenu" role="menu">
                      {[
                        { address: ALL_WALLETS as string, label: "All wallets", logo: walletLogo(null), short: "" },
                        ...wallets.map((w) => ({ address: w.address as string, label: w.label, logo: walletLogo(w), short: shortAddr(w.address) })),
                      ].map(
                        (w) => (
                          <button
                            key={w.address}
                            className="pf-menu__item"
                            role="menuitemradio"
                            aria-checked={scope === w.address}
                            type="button"
                            onClick={() => {
                              setScope(w.address);
                              setMenuOpen(false);
                            }}
                          >
                            <Image className="pf-menu__logo" src={w.logo} alt="" width={20} height={20} />
                            {w.label}
                            {w.short ? <span className="rx-num pf-addr">{w.short}</span> : null}
                            <Check className="pf-menu__check size-3.5" aria-hidden="true" />
                          </button>
                        ),
                      )}
                      <hr />
                      <button
                        className="pf-menu__item"
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          linkWallet();
                        }}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        Connect another wallet
                      </button>
                    </div>
                  ) : null}
                </div>
                <button className="rx-btn rx-btn--secondary" type="button" onClick={() => requestShellAction("deposit")}>
                  <Wallet className="size-3.5" aria-hidden="true" />
                  Deposit
                </button>
                {/* owner, 2026-12-04: Withdraw beside Deposit (the same popup, opened on Withdraw) */}
                <button className="rx-btn rx-btn--secondary" type="button" onClick={() => requestShellAction("withdraw")}>
                  <ArrowUpFromLine className="size-3.5" aria-hidden="true" />
                  Withdraw
                </button>
                <button
                  className="rx-btn rx-btn--primary pf-share-btn"
                  type="button"
                  onClick={() => setShare("ALL")}
                  disabled={!traded}
                  title={traded ? undefined : "Trade on RaptorX to share your PNL"}
                >
                  <Share className="size-3.5" aria-hidden="true" />
                  Share PNL
                </button>
              </div>
            ) : null}
          </div>

          {signedOut ? (
            <HubSignedOut
              id="pfSignedOut"
              icon={<Wallet className="size-7 text-rx-gold" aria-hidden="true" />}
              title="Log in to see your portfolio"
              onLogin={() => (authenticated ? login() : requestShellAction("account"))}
            >
              Your RaptorX Base wallet and connected wallets, with live value and profit and loss.
            </HubSignedOut>
          ) : failed ? (
            <section className="rx-raised pf-empty" role="alert">
              <h2 className="pf-h2">Couldn&apos;t load your portfolio</h2>
              <p>{error?.message || trading.error?.message || "Prices or balances didn't load. Try again in a moment."}</p>
              <button
                className="rx-btn rx-btn--secondary"
                type="button"
                onClick={() => void resync().catch(() => undefined).then(() => refetch())}
                disabled={isFetching}
              >
                Try again
              </button>
            </section>
          ) : (
            <>
              <section className="pf-top">
                <div className="rx-raised pf-hero" aria-labelledby="pfValueLbl">
                  <div className="pf-hero__head">
                    <div>
                      <span className="pf-k" id="pfValueLbl">
                        Total value
                      </span>
                      {loadingAll ? (
                        <div className="rx-skel pf-total-skel" />
                      ) : (
                        <div className="pf-total rx-num">{usd(totals?.valueUsd ?? 0)}</div>
                      )}
                      <div className="pf-delta">
                        {!loadingAll && totals && rows.length ? (
                          <>
                            <span className={`rx-num ${totals.dayChangeUsd >= 0 ? "up" : "down"}`}>
                              {pnlUsd(totals.dayChangeUsd)}
                              {totals.dayChangePct != null ? ` (${pct(totals.dayChangePct)})` : ""}
                            </span>
                            <span>today</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <div className="pf-hero__ctl">
                      <div className="rx-seg" role="group" aria-label="Chart shows">
                        {(["value", "pnl"] as const).map((m) => (
                          <button
                            key={m}
                            className={`rx-seg__item${mode === m ? " is-active" : ""}`}
                            type="button"
                            aria-pressed={mode === m}
                            onClick={() => setMode(m)}
                          >
                            {m === "value" ? "Value" : "PNL"}
                          </button>
                        ))}
                      </div>
                      <div className="rx-seg" role="group" aria-label="Range">
                        {RANGES.map((r) => (
                          <button
                            key={r}
                            className={`rx-seg__item${range === r ? " is-active" : ""}`}
                            type="button"
                            aria-pressed={range === r}
                            onClick={() => setRange(r)}
                          >
                            {r === "ALL" ? "All" : r}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <PortfolioChart
                    points={points}
                    mode={mode}
                    range={range}
                    loading={loadingAll || history.isLoading}
                    emptyText={
                      history.isError
                        ? "The chart didn't load. Try again in a moment."
                        : mode === "pnl" && traded
                          ? "Price history isn't available right now. Try again in a moment."
                          : chartNote
                    }
                  />
                  <p className="pf-note">
                    {points.length > 1 ? chartNote : ""}
                    {data?.partial ? " Some wallets or prices couldn't be read just now, so numbers may be incomplete." : ""}
                  </p>
                </div>

                <div className="pf-side">
                  <dl className="pf-stats">
                    {stats.map((s) => (
                      <div key={s.k} className="rx-raised">
                        <dt>{s.k}</dt>
                        <dd className={`rx-num ${s.tone}`}>{loadingAll ? "…" : s.v}</dd>
                        <small className={s.subUp === true ? "up" : s.subUp === false ? "down" : ""}>{loadingAll ? "" : s.sub}</small>
                      </div>
                    ))}
                  </dl>
                  <div className="rx-raised pf-alloc">
                    <div className="pf-alloc__head">
                      <span className="pf-k">Allocation</span>
                      <span className="pf-k rx-num">{rows.length ? `${rows.length} token${rows.length === 1 ? "" : "s"}` : ""}</span>
                    </div>
                    <div
                      className="pf-alloc__bar"
                      role="img"
                      aria-label={
                        parts.length
                          ? `Allocation by token: ${parts.map(([s, v]) => `${s} ${fmt(share100(v), 1)}%`).join(", ")}`
                          : "No allocation yet"
                      }
                    >
                      {parts.map(([s, v, c]) => (
                        <i key={s} style={{ flex: v, background: c }} title={`${s} ${fmt(share100(v), 1)}%`} />
                      ))}
                    </div>
                    <ul className="pf-alloc__list">
                      {parts.map(([s, v, c]) => (
                        <li key={s}>
                          <i style={{ background: c }} />
                          <span>{s}</span>
                          <b className="rx-num">{fmt(share100(v), 1)}%</b>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </section>

              <section className="rx-raised board dt pf-board" aria-labelledby="pfHoldTitle">
                <div className="dt-bar">
                  <h2 className="pf-h2" id="pfHoldTitle">
                    Holdings
                  </h2>
                  <div className="dt-bar__right">
                    <Link className="rx-btn rx-btn--secondary rx-btn--s" href={TRADE_HISTORY_HREF}>
                      Trade history
                    </Link>
                    <label className="pf-dust">
                      <input type="checkbox" checked={hideDust} onChange={(e) => toggleDust(e.target.checked)} /> Hide
                      balances under $1
                    </label>
                  </div>
                </div>
                {loadingAll ? (
                  <div className="pf-skel-list" aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="rx-skel" />
                    ))}
                  </div>
                ) : empty || visible.length === 0 ? (
                  <div className="pf-none">
                    <p>
                      {empty
                        ? "No tokens on Base in this wallet yet."
                        : "Only balances under $1 here. Untick “Hide balances under $1” to see them."}
                    </p>
                    {empty ? (
                      <button className="rx-btn rx-btn--primary rx-btn--s" type="button" onClick={() => requestShellAction("deposit")}>
                        Deposit
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <div className="board__scroll">
                    <table className="h-table pf-table">
                      <thead>
                        <tr>
                          <th>Token</th>
                          <th>Balance</th>
                          <th>Price</th>
                          <th>24h</th>
                          <th>Value</th>
                          <th>Avg cost</th>
                          <th>PNL</th>
                          <th>Allocation</th>
                          <th>
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visible.map((r) => {
                          const c = r.change24hPct;
                          return (
                            <tr key={r.token.address}>
                              <td>
                                <Link className="h-name" href={tokenHref(r.token.address)}>
                                  <TokenLogo row={r} />
                                  <span>
                                    <b>${r.token.symbol}</b>
                                    <small>
                                      {r.token.name ? `${r.token.name} · ` : ""}
                                      {walletName(r.wallets.map((w) => w.address))}
                                    </small>
                                  </span>
                                </Link>
                              </td>
                              <td className="rx-num">{amtFmt(Number(r.amount.amount))}</td>
                              <td className="rx-num">{r.priceUsd != null ? priceFmt(r.priceUsd) : "—"}</td>
                              <td className={`rx-num ${c == null ? "td-muted" : c >= 0 ? "up" : "down"}`}>{c != null ? pct(c) : "—"}</td>
                              <td className="rx-num pf-strong">{r.valueUsd != null ? usd(r.valueUsd) : "—"}</td>
                              <td className="rx-num td-muted">{r.avgCostUsd != null ? priceFmt(r.avgCostUsd) : "—"}</td>
                              <td className="pf-pnl">
                                <PnlCell row={r} />
                              </td>
                              <td>
                                <span className="pf-meter">
                                  <i style={{ width: `${share100(r.valueUsd).toFixed(1)}%` }} />
                                </span>
                                <span className="rx-num td-muted pf-meter__n">{fmt(share100(r.valueUsd), 1)}%</span>
                              </td>
                              <td>{acts(r)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <ul className="h-list rc-list" aria-label="Holdings">
                      {visible.map((r) => {
                        const c = r.change24hPct;
                        return (
                          <li key={r.token.address} className="rc">
                            <div className="rc__head">
                              <Link className="h-name rc__name" href={tokenHref(r.token.address)}>
                                <TokenLogo row={r} size={40} />
                                <span>
                                  <b>${r.token.symbol}</b>
                                  <small className="pf-rc__sub">
                                    <span>
                                      {amtFmt(Number(r.amount.amount))} · {r.priceUsd != null ? priceFmt(r.priceUsd) : "—"}
                                    </span>
                                    {/* the price's 24h move, small and in brackets beside the price, so it isn't read
                                        as the position's PNL (owner, 2026-12-04); it wraps under the price, whole,
                                        when the card is too narrow */}
                                    {c != null ? (
                                      <>
                                        {" "}
                                        <span className={`pf-rc__chg rx-num ${c >= 0 ? "up" : "down"}`}>({pct(c)} 24h)</span>
                                      </>
                                    ) : null}
                                  </small>
                                </span>
                              </Link>
                              <span className="pf-rc__v">
                                <b className="rx-num">{r.valueUsd != null ? usd(r.valueUsd) : "—"}</b>
                              </span>
                            </div>
                            <dl className="rc__stats">
                              <div>
                                <dt>Avg cost</dt>
                                <dd className="rx-num">{r.avgCostUsd != null ? priceFmt(r.avgCostUsd) : "—"}</dd>
                              </div>
                              <div>
                                <dt>PNL</dt>
                                <dd className="pf-pnl">
                                  <PnlCell row={r} />
                                </dd>
                              </div>
                              <div>
                                <dt>Allocation</dt>
                                <dd className="rx-num">{fmt(share100(r.valueUsd), 1)}%</dd>
                              </div>
                            </dl>
                            <div className="rc__foot">{acts(r, true)}</div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </section>

              {data?.coverage === "known" && !empty ? (
                <p className="pf-note pf-cover">
                  Shows ETH, popular Base tokens and tokens you traded on RaptorX. A rarely used token may be missing.
                </p>
              ) : null}

              {/* design: "Prediction positions" → orders.html (My orders and positions tab) */}
              <Link className="rx-raised pf-pm" href={ACCOUNT_HUB.orders}>
                <span className="pf-pm__logos">
                  <Image src="/images/brands/kalshi.webp" alt="" width={28} height={28} />
                  <Image src="/images/brands/polymarket.webp" alt="" width={28} height={28} />
                </span>
                <span className="pf-pm__t">
                  <b>Prediction positions</b>
                  <small>Kalshi, Polymarket, Limitless, Myriad and Predict.fun positions live in My orders.</small>
                </span>
                <span className="pf-pm__go">
                  My orders and positions
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </span>
              </Link>
            </>
          )}
    </HubShell>
  );
}
