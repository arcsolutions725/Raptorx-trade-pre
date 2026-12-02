/**
 * Risk warnings shown before a trade, and the list of blocked tokens.
 * Pure (no I/O) so the rules are unit-tested.
 */
import type { RiskInfo, RiskLevel } from "@/lib/contracts/trading";

/** Tokens nobody may trade through RaptorX (lowercase). Add scams here. */
const BLOCKED_TOKENS = new Set<string>([]);

/** Extra blocked tokens from BLOCKED_TOKENS env (comma-separated addresses). */
export function isBlockedToken(address: string): boolean {
  const a = address.toLowerCase();
  if (BLOCKED_TOKENS.has(a)) return true;
  const extra = process.env.BLOCKED_TOKENS ?? "";
  return extra
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .includes(a);
}

export interface RiskInput {
  liquidityUsd: number | null;
  pairCreatedAt: Date | null;
  /** Sell tax of the traded token, bps (a honeypot has a very high one). */
  sellTaxBps: number;
  buyTaxBps: number;
  priceImpactBps: number | null;
  now?: Date;
}

const LEVELS: RiskLevel[] = ["none", "warning", "danger"];
const worse = (a: RiskLevel, b: RiskLevel) => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);
const usd = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`);

export function assessRisk(input: RiskInput): RiskInfo {
  let level: RiskLevel = "none";
  const reasons: string[] = [];
  const flag = (l: RiskLevel, reason: string) => {
    level = worse(level, l);
    reasons.push(reason);
  };

  const liq = input.liquidityUsd;
  if (liq == null) flag("warning", "Liquidity unknown");
  else if (liq < 10_000) flag("danger", `Liquidity under ${usd(10_000)}`);
  else if (liq < 100_000) flag("warning", `Liquidity under ${usd(100_000)}`);

  const tax = Math.max(input.sellTaxBps, input.buyTaxBps);
  if (input.sellTaxBps >= 5000) flag("danger", "You may not be able to sell this token");
  else if (tax >= 1000) flag("danger", `Token tax of ${Math.round(tax / 100)}%`);
  else if (tax > 0) flag("warning", `Token tax of ${(tax / 100).toFixed(tax % 100 ? 1 : 0)}%`);

  if (input.priceImpactBps != null) {
    if (input.priceImpactBps >= 1500) flag("danger", `Price impact of ${Math.round(input.priceImpactBps / 100)}%`);
    else if (input.priceImpactBps >= 500) flag("warning", `Price impact of ${Math.round(input.priceImpactBps / 100)}%`);
  }

  if (input.pairCreatedAt) {
    const ageMs = (input.now ?? new Date()).getTime() - input.pairCreatedAt.getTime();
    if (ageMs < 24 * 3600_000) flag("warning", "Token is less than a day old");
  }

  return { level, reasons };
}
