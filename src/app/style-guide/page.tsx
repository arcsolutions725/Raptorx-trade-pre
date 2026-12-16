import type { Metadata } from "next";
import "@/styles/pages/style-guide.css";
import { StyleGuideView } from "./StyleGuideView";

export const metadata: Metadata = {
  title: "Style guide",
  robots: { index: false, follow: false },
};

export default function StyleGuidePage() {
  return <StyleGuideView />;
}
