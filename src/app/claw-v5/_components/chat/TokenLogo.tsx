"use client";

import { useState } from "react";
import { monogramBackground, monogramOf } from "@/app/(rexscreener)/_components/trendingtable/tablecontent/tokenMeta";
import { NO_LOGO_SRC } from "@/lib/thumb";

/**
 * Token logo in a Claw answer's table cell (markdown `![logo](src "SYMBOL")`, see lib/ai/tools/crypto/tokenTable.ts);
 * the screener's monogram badge when there's none or it fails. Styles: `.claw-md-logo` (claw.css, ask-claw.css).
 */
export function TokenLogo({ src, symbol }: { src?: string; symbol: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || src === NO_LOGO_SRC || failed) {
    return (
      <span className="claw-md-logo claw-md-logo--mono" style={{ background: monogramBackground(symbol) }} aria-hidden>
        {monogramOf(symbol)}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="claw-md-logo" loading="lazy" decoding="async" width={20} height={20} onError={() => setFailed(true)} />
  );
}
