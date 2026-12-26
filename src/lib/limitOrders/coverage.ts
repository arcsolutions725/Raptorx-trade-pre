/**
 * Eligibility coverage for listed Base contracts. Every listing is checked
 * dynamically; there is no static token shortlist.
 */
import { assessLimitEligibility, loadLimitSnapshot } from "./eligibility";

export interface CoverageRow {
  tokenAddress: string;
  priceOrders: boolean;
  capOrders: boolean;
  reasons: string[];
}

export async function reportLimitCoverage(limit = 40) {
  const tokens = await listedBaseTokens(limit);
  const rows: CoverageRow[] = [];
  const reasons: Record<string, number> = {};
  let price = 0;
  let cap = 0;
  let neither = 0;
  for (const token of tokens) {
    const snapshot = await loadLimitSnapshot(token, "USDC");
    const priceElig = assessLimitEligibility(snapshot, "price");
    const capElig = assessLimitEligibility(snapshot, "cap");
    if (priceElig.priceOrders) price += 1;
    if (capElig.capOrders) cap += 1;
    if (!priceElig.priceOrders && !capElig.capOrders) neither += 1;
    for (const reason of new Set([...priceElig.reasons, ...capElig.reasons])) {
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    }
    rows.push({
      tokenAddress: token,
      priceOrders: priceElig.priceOrders,
      capOrders: capElig.capOrders,
      reasons: [...new Set([...priceElig.reasons, ...capElig.reasons])],
    });
  }
  return {
    checked: rows.length,
    priceOrders: price,
    capOrders: cap,
    neither,
    reasons,
    rows,
  };
}

async function listedBaseTokens(limit: number): Promise<string[]> {
  const found = new Set<string>();
  for (const url of [
    "https://api.dexscreener.com/token-profiles/latest/v1",
    "https://api.dexscreener.com/token-boosts/latest/v1",
  ]) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(6_000) });
      if (!res.ok) continue;
      const json = await res.json();
      const list = Array.isArray(json) ? json : [];
      for (const item of list) {
        const chain = String(item?.chainId ?? "").toLowerCase();
        const address = String(item?.tokenAddress ?? "");
        if ((chain === "base" || chain === "8453") && /^0x[a-fA-F0-9]{40}$/.test(address)) {
          found.add(address.toLowerCase());
        }
        if (found.size >= limit) break;
      }
    } catch {
      // Coverage still reports whatever listings were reached.
    }
    if (found.size >= limit) break;
  }
  return [...found].slice(0, limit);
}
