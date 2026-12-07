import type { Metadata } from "next";
import ReferralsPageView from "../_components/ReferralsPageView";

export const metadata: Metadata = {
  title: "Referrals",
  description: "Your RaptorX invite link, the traders who joined with it and how much they trade.",
  robots: { index: false, follow: false },
};

/** design/referrals.html: earnings and Claim, invite link and code, stats, referred traders and payouts. */
export default function ReferralsPage() {
  return <ReferralsPageView />;
}
