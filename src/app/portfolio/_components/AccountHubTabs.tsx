"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { FileText, List, UserPlus, Wallet } from "lucide-react";
import { ACCOUNT_HUB } from "@/lib/appRoutes";

export type AccountHubPage = keyof typeof ACCOUNT_HUB;

const TABS: { key: AccountHubPage; label: string; short?: string; Icon: typeof Wallet }[] = [
  { key: "portfolio", label: "Portfolio", Icon: Wallet },
  { key: "orders", label: "My orders & positions", short: "Orders & positions", Icon: List },
  { key: "history", label: "Report history", Icon: FileText },
  // designer PR #7 (design/referrals.html), in the account section as its fourth tab
  { key: "referrals", label: "Referrals", Icon: UserPlus },
];

/**
 * The account section's tab bar (owner's request: Portfolio · My orders & positions · Report
 * history on one tabbed page; Referrals added with the designer's page), right under the breadcrumb
 * on every page so switching keeps it in place. Links with aria-current; phones get four equal
 * columns (icon over a short label, two lines at most), and the bar scrolls sideways with the
 * current tab in view if it still runs out of room.
 * Styles: styles/pages/hub.css (.hub-tabs).
 */
export function AccountHubTabs({ active }: { active: AccountHubPage }) {
  const scroller = useRef<HTMLDivElement>(null);

  // keep the current tab in view when the bar scrolls (phones)
  useEffect(() => {
    const el = scroller.current;
    const cur = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el || !cur || el.scrollWidth <= el.clientWidth) return;
    const left = cur.offsetLeft - 16;
    const right = cur.offsetLeft + cur.offsetWidth + 16;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }, [active]);

  return (
    <nav className="hub-tabs" aria-label="Account pages">
      <div className="hub-tabs__scroll" ref={scroller}>
        <div className="rx-seg hub-tabs__seg">
          {TABS.map(({ key, label, short, Icon }) => {
            const on = key === active;
            return (
              <Link
                key={key}
                href={ACCOUNT_HUB[key]}
                className={`rx-seg__item hub-tabs__item${on ? " is-active" : ""}`}
                aria-current={on ? "page" : undefined}
                aria-label={short ? label : undefined}
                scroll={false}
              >
                <Icon className="size-[15px]" aria-hidden="true" />
                {short ? (
                  <>
                    {/* phones: the short label (four columns, icon over the label) */}
                    <span className="hub-tabs__l">{label}</span>
                    <span className="hub-tabs__s">{short}</span>
                  </>
                ) : (
                  label
                )}
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
