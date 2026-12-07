"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import RexHeader from "@/components/ui/layout/Header";
import Footer from "@/components/ui/layout/Footer";
import { AskClawFab } from "@/components/ui/AskClawFab";
import { AccountHubTabs, type AccountHubPage } from "./AccountHubTabs";
import "@/styles/pages/portfolio.css";
import "@/styles/pages/hub.css";

/**
 * Shell of the account section (Portfolio · My orders & positions · Report history · Referrals): header,
 * breadcrumb, the section's tab bar, the page body, footer and the Ask Claw pill. Same frame on
 * all three pages (design/portfolio.html, orders.html, history.html) so the tabs stay put.
 */
export function HubShell({
  active,
  crumb,
  current,
  busy,
  children,
  overlay,
}: {
  active: AccountHubPage;
  /** Breadcrumb parent (the prototype's: RexScreener, or Rex Predictions for My orders). */
  crumb: { href: string; label: string };
  /** Breadcrumb current page. */
  current: string;
  busy?: boolean;
  children: ReactNode;
  /** Dialogs rendered outside the scroller (Share PNL). */
  overlay?: ReactNode;
}) {
  return (
    <div className="rx-pf-shell relative flex h-dvh w-full flex-col overflow-hidden">
      <div className="shrink-0">
        <RexHeader />
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <main className="rx-pf pf-page rx-hub" id="main" aria-busy={busy || undefined}>
          <nav className="crumbs" aria-label="Breadcrumb">
            <Link href={crumb.href}>{crumb.label}</Link>
            <ChevronRight className="size-3" aria-hidden="true" />
            <span aria-current="page">{current}</span>
          </nav>
          <AccountHubTabs active={active} />
          {children}
        </main>
      </div>

      {/* design: the footer bar (desktop) and the tab bar (phones) stay at the bottom of the screen */}
      <div className="shrink-0">
        <Footer />
      </div>

      <AskClawFab />
      {overlay}
    </div>
  );
}

/** Signed-out panel shared by the three pages (as on Portfolio): icon, title, line, Log in. */
export function HubSignedOut({
  id,
  icon,
  title,
  children,
  onLogin,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
  onLogin: () => void;
}) {
  return (
    <section className="rx-raised pf-empty" aria-labelledby={id}>
      {icon}
      <h2 className="pf-h2" id={id}>
        {title}
      </h2>
      <p>{children}</p>
      <button className="rx-btn rx-btn--primary" type="button" onClick={onLogin}>
        Log in
      </button>
    </section>
  );
}
