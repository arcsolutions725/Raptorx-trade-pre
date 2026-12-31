import type { StackWidgetType } from "@/lib/stacks/catalog";

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export function StudioIcon({
  name,
  size = 16,
}: {
  name:
    | "layout"
    | "grid"
    | "palette"
    | "stack"
    | "pen"
    | "chevr"
    | "upload"
    | "eye"
    | "plus"
    | "check"
    | "x"
    | "info"
    | "share"
    | "monitor"
    | "tablet"
    | "phone";
  size?: number;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {name === "layout" ? (
        <g {...stroke}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="2" />
          <path d="M3.5 9.5h17M10 9.5v11" />
        </g>
      ) : null}
      {name === "grid" ? (
        <g {...stroke}>
          <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
          <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
          <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
        </g>
      ) : null}
      {name === "palette" ? (
        <>
          <path d="M12 3a9 9 0 100 18c1.2 0 1.8-.9 1.8-1.8 0-1.2-1-1.6-1-2.6 0-.9.7-1.6 1.6-1.6H17a4 4 0 004-4c0-4.4-4-8-9-8z" {...stroke} strokeWidth={1.8} />
          <g fill="currentColor">
            <circle cx="7.5" cy="11" r="1.3" />
            <circle cx="10" cy="7" r="1.3" />
            <circle cx="14.5" cy="7" r="1.3" />
          </g>
        </>
      ) : null}
      {name === "stack" ? <path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" {...stroke} /> : null}
      {name === "pen" ? <path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" {...stroke} /> : null}
      {name === "chevr" ? <path d="M9 6l6 6-6 6" {...stroke} strokeWidth={2.2} /> : null}
      {name === "upload" ? <path d="M12 16V4M7 9l5-5 5 5M4 16v4h16v-4" {...stroke} /> : null}
      {name === "eye" ? (
        <>
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" {...stroke} />
          <circle cx="12" cy="12" r="3" {...stroke} />
        </>
      ) : null}
      {name === "plus" ? <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /> : null}
      {name === "check" ? <path d="M5 12l5 5 9-10" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {name === "x" ? <path d="M4 4l16 16M20 4L4 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /> : null}
      {name === "info" ? (
        <>
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M12 11v5M12 7.5v.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </>
      ) : null}
      {name === "share" ? <path d="M4 12v7h16v-7M12 3v12M7 8l5-5 5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {name === "monitor" ? (
        <g {...stroke}>
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </g>
      ) : null}
      {name === "tablet" ? (
        <g {...stroke}>
          <rect x="5" y="3" width="14" height="18" rx="2" />
          <path d="M11 18h2" />
        </g>
      ) : null}
      {name === "phone" ? (
        <g {...stroke}>
          <rect x="7" y="3" width="10" height="18" rx="2" />
          <path d="M11 18h2" />
        </g>
      ) : null}
    </svg>
  );
}

const WI: Record<StackWidgetType, string> = {
  header:
    '<rect x="3" y="4" width="18" height="16" rx="3" fill="#2A2622"/><rect x="5.5" y="7" width="9" height="2.6" rx="1.3" fill="#FFB800"/><rect x="5.5" y="11.4" width="13" height="1.6" rx=".8" fill="#9C9488"/><rect x="5.5" y="15" width="4" height="2.4" rx="1.2" fill="#45E3A3"/><rect x="10.5" y="15" width="4" height="2.4" rx="1.2" fill="#FF6B6B"/>',
  chart:
    '<rect x="3" y="3" width="18" height="18" rx="4" fill="#12261E"/><path d="M5 16.5l3.5-4 3 2.5 3.8-6 3.7 3.5V19H5z" fill="#45E3A3" fill-opacity=".28"/><path d="M5 16.5l3.5-4 3 2.5 3.8-6 3.7 3.5" fill="none" stroke="#45E3A3" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="15.3" cy="9" r="1.7" fill="#FFB800"/>',
  watchlist:
    '<rect x="3" y="3" width="18" height="18" rx="4" fill="#2A2210"/><path d="M8.5 5.2l1.2 2.5 2.7.4-2 1.9.5 2.7-2.4-1.3-2.4 1.3.5-2.7-2-1.9 2.7-.4z" fill="#FFB800"/><rect x="13.5" y="7" width="5" height="1.8" rx=".9" fill="#F5EFE6"/><rect x="6" y="14" width="12.5" height="1.8" rx=".9" fill="#45E3A3"/><rect x="6" y="17.2" width="9" height="1.8" rx=".9" fill="#FF6B6B"/>',
  markets:
    '<circle cx="12" cy="12" r="9" fill="#1C1A2E"/><path d="M12 3a9 9 0 0 1 8.6 11.6L12 12z" fill="#45E3A3"/><path d="M20.6 14.6A9 9 0 0 1 12 21V12z" fill="#FF6B6B"/><circle cx="12" cy="12" r="4.2" fill="#FFB800"/><path d="M12 9.8V12l1.5 1" fill="none" stroke="#1A1200" stroke-width="1.4" stroke-linecap="round"/>',
  ticket:
    '<rect x="3" y="3" width="18" height="18" rx="4" fill="#1D1B19"/><path d="M8.5 16.5V7.5M5.8 10.2l2.7-2.7 2.7 2.7" fill="none" stroke="#45E3A3" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.5 7.5v9M12.8 13.8l2.7 2.7 2.7-2.7" fill="none" stroke="#FF6B6B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  positions:
    '<rect x="3" y="6" width="18" height="14" rx="3" fill="#FFB800"/><rect x="3" y="4" width="14" height="4" rx="2" fill="#C98F00"/><rect x="14" y="11" width="7" height="5" rx="2.5" fill="#1A1200"/><circle cx="16.6" cy="13.5" r="1.2" fill="#45E3A3"/>',
  performance:
    '<rect x="3" y="3" width="18" height="18" rx="4" fill="#12261E"/><rect x="6" y="13" width="2.6" height="5" rx="1" fill="#45E3A3" fill-opacity=".55"/><rect x="10.7" y="10.5" width="2.6" height="7.5" rx="1" fill="#45E3A3" fill-opacity=".75"/><rect x="15.4" y="7" width="2.6" height="11" rx="1" fill="#45E3A3"/><path d="M5.5 11l5-3.5 3 1.5 5-4" fill="none" stroke="#FFB800" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  allocation:
    '<circle cx="12" cy="12" r="8" fill="none" stroke="#6F8FFF" stroke-width="4.5"/><path d="M12 4a8 8 0 0 1 8 8" fill="none" stroke="#FFB800" stroke-width="4.5"/><path d="M20 12a8 8 0 0 1-6.4 7.8" fill="none" stroke="#45E3A3" stroke-width="4.5"/><path d="M13.6 19.8A8 8 0 0 1 6.3 17.6" fill="none" stroke="#FF6B6B" stroke-width="4.5"/>',
  movers:
    '<rect x="3" y="3" width="8.4" height="8.4" rx="2.2" fill="#45E3A3"/><rect x="12.6" y="3" width="8.4" height="8.4" rx="2.2" fill="#FF6B6B" fill-opacity=".8"/><rect x="3" y="12.6" width="8.4" height="8.4" rx="2.2" fill="#FF6B6B" fill-opacity=".5"/><rect x="12.6" y="12.6" width="8.4" height="8.4" rx="2.2" fill="#45E3A3" fill-opacity=".6"/>',
  news:
    '<circle cx="12" cy="12" r="9" fill="#17305E"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9M12 3C9.4 5.6 8.2 8.6 8.2 12s1.2 6.4 3.8 9" fill="none" stroke="#6F8FFF" stroke-width="1.4"/><circle cx="17.5" cy="6.5" r="3" fill="#FFB800"/>',
  research:
    '<path d="M6 3h8.5L19 7.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" fill="#F5EFE6"/><path d="M14.5 3v4.5H19" fill="#C9C1B5"/><rect x="7.5" y="10" width="9" height="1.6" rx=".8" fill="#FFB800"/><rect x="7.5" y="13.4" width="9" height="1.4" rx=".7" fill="#9C9488"/><rect x="7.5" y="16.4" width="6" height="1.4" rx=".7" fill="#9C9488"/>',
  claw:
    '<circle cx="12" cy="12" r="9" fill="#3A1406"/><path d="M8 16.5c.5-4.5 3-8 7.5-9.5-2 2-3.2 4.6-3.4 8M11 17c.6-2.6 2.2-4.6 4.6-5.6" fill="none" stroke="#FF6A13" stroke-width="2" stroke-linecap="round"/><circle cx="15.8" cy="7.4" r="1.4" fill="#FFB800"/>',
  text:
    '<rect x="3" y="3" width="18" height="18" rx="4" fill="#2A2622"/><rect x="6" y="7" width="9" height="1.6" rx=".8" fill="#F5EFE6"/><rect x="6" y="10.5" width="7" height="1.6" rx=".8" fill="#9C9488"/><path d="M12.5 17.5l1-3.2 5-5 2.2 2.2-5 5z" fill="#FFB800"/>',
  image:
    '<rect x="3" y="4" width="18" height="16" rx="3" fill="#1B2E52"/><circle cx="16.5" cy="8.5" r="2" fill="#FFB800"/><path d="M3 17l5-5.5 4 4 2.5-2.5L21 18v.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" fill="#45E3A3"/>',
};

export function WidgetIcon({ t, size = 22 }: { t: StackWidgetType; size?: number }) {
  return <svg className="tm-wi" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: WI[t] || WI.text }} />;
}
