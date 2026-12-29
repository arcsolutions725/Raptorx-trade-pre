import "@/styles/pages/stack-terminal.css";
import "@/styles/pages/stack-page.css";
import "@/styles/pages/stack-studio.css";
import "@/styles/pages/newsroom.css";

export default function StacksLayout({ children }: { children: React.ReactNode }) {
  return <div className="rx-app-bg">{children}</div>;
}
