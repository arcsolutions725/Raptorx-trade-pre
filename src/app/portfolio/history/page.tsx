import type { Metadata } from "next";
import HistoryPageView from "../_components/HistoryPageView";

export const metadata: Metadata = {
  title: "Report history",
  description: "Every token and prediction report you generated on RaptorX, newest first.",
  robots: { index: false, follow: false },
};

/** design/history.html: All · Token reports · Prediction reports, search, Report / Kind / Source /
 *  Last generated / Open. */
export default function HistoryPage() {
  return <HistoryPageView />;
}
