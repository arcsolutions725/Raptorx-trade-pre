type IconName = "globe" | "stack" | "fork" | "eye" | "wallet" | "plus" | "panel";

export function NavIcon({ name, size = 16 }: { name: IconName; size?: number }) {
  const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {name === "globe" ? (
        <>
          <circle cx="12" cy="12" r="9" {...stroke} />
          <path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" {...stroke} />
        </>
      ) : null}
      {name === "stack" ? <path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" {...stroke} strokeWidth={1.9} /> : null}
      {name === "fork" ? (
        <g fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <circle cx="6" cy="5" r="2.2" />
          <circle cx="18" cy="5" r="2.2" />
          <circle cx="12" cy="19" r="2.2" />
          <path d="M6 7.2v1.3c0 2.2 1.8 4 4 4h4c2.2 0 4-1.8 4-4V7.2M12 12.5v4.3" />
        </g>
      ) : null}
      {name === "eye" ? (
        <>
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" {...stroke} strokeWidth={1.9} />
          <circle cx="12" cy="12" r="3" {...stroke} strokeWidth={1.9} />
        </>
      ) : null}
      {name === "wallet" ? <path d="M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 7l12-4v4M16 13.5h2" {...stroke} /> : null}
      {name === "plus" ? <path d="M12 5v14M5 12h14" {...stroke} /> : null}
      {name === "panel" ? (
        <>
          <rect x="3" y="4" width="18" height="16" rx="3" {...stroke} />
          <path d="M9 4v16" {...stroke} />
        </>
      ) : null}
    </svg>
  );
}
