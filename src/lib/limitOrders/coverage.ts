/**
 * Eligibility coverage for listed Base contracts. Every listing is checked
 * dynamically; there is no static token shortlist.
 */
import { prisma } from "@/lib/prisma";
import { assessLimitEligibility, loadLimitSnapshot } from "./eligibility";

export interface CoverageRow {
  tokenAddress: string;
  priceOrders: boolean;
  capOrders: boolean;
  reasons: string[];
}

const PAGE = 40;

export async function reportLimitCoverage(limit = PAGE) {
  const cursorRow = await prisma.limitOrderControl.findUnique({ where: { id: "coverage-cursor" } });
  const offset = Number(cursorRow?.reason ?? "0") || 0;
  const listed = await listedBaseTokens(offset, limit);
  const openTokens = await prisma.limitOrder.findMany({
    where: { status: { in: ["OPEN", "CHECKING", "PAUSED"] } },
    select: { tokenAddress: true },
    distinct: ["tokenAddress"],
  });
  const tokens = [...new Set([...listed.tokens, ...openTokens.map((row) => row.tokenAddress)])];
  const previous = await readStoredCoverage();
  const rows: CoverageRow[] = previous.rows.filter((row) => !tokens.includes(row.tokenAddress));
  const reasons: Record<string, number> = { ...previous.reasons };
  for (const token of tokens) {
    const snapshot = await loadLimitSnapshot(token, "USDC");
    const priceElig = assessLimitEligibility(snapshot, "price");
    const capElig = assessLimitEligibility(snapshot, "cap");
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
  const nextOffset = listed.done ? 0 : offset + listed.tokens.length;
  await prisma.limitOrderControl.upsert({
    where: { id: "coverage-cursor" },
    create: { id: "coverage-cursor", paused: false, reason: String(nextOffset) },
    update: { reason: String(nextOffset) },
  });
  const summary = {
    checked: rows.length,
    priceOrders: rows.filter((row) => row.priceOrders).length,
    capOrders: rows.filter((row) => row.capOrders).length,
    neither: rows.filter((row) => !row.priceOrders && !row.capOrders).length,
    reasons,
    offset,
    nextOffset,
    source: listed.source,
    rows: rows.slice(-500),
    at: new Date().toISOString(),
  };
  await prisma.limitOrderControl.upsert({
    where: { id: "coverage-report" },
    create: { id: "coverage-report", paused: false, reason: JSON.stringify(summary) },
    update: { reason: JSON.stringify(summary) },
  });
  return summary;
}

async function readStoredCoverage(): Promise<{ rows: CoverageRow[]; reasons: Record<string, number> }> {
  const row = await prisma.limitOrderControl.findUnique({ where: { id: "coverage-report" } });
  if (!row?.reason) return { rows: [], reasons: {} };
  try {
    const parsed = JSON.parse(row.reason) as { rows?: CoverageRow[]; reasons?: Record<string, number> };
    return { rows: parsed.rows ?? [], reasons: parsed.reasons ?? {} };
  } catch {
    return { rows: [], reasons: {} };
  }
}

async function listedBaseTokens(offset: number, limit: number): Promise<{ tokens: string[]; done: boolean; source: string }> {
  const birdeye = await birdeyePage(offset, limit);
  if (birdeye.tokens.length) return birdeye;
  const fallback = await dexScreenerListings();
  return { tokens: fallback.slice(offset, offset + limit), done: offset + limit >= fallback.length, source: "dexscreener" };
}

async function birdeyePage(offset: number, limit: number): Promise<{ tokens: string[]; done: boolean; source: string }> {
  const apiKey = process.env.UNIBLOCK_API_KEY?.trim();
  if (!apiKey) return { tokens: [], done: true, source: "birdeye" };
  try {
    const url = new URL("https://api.uniblock.dev/direct/v1/Birdeye/defi/v3/token/list");
    url.searchParams.set("sort_by", "volume_24h_usd");
    url.searchParams.set("sort_type", "desc");
    url.searchParams.set("offset", String(offset));
    url.searchParams.set("limit", String(Math.min(limit, 100)));
    const res = await fetch(url, {
      headers: { accept: "application/json", "x-chain": "base", "x-api-key": apiKey },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return { tokens: [], done: true, source: "birdeye" };
    const json = await res.json();
    const items = Array.isArray(json?.data?.items) ? json.data.items : Array.isArray(json?.data?.tokens) ? json.data.tokens : [];
    const tokens = items
      .map((item: { address?: string; tokenAddress?: string }) => String(item.address ?? item.tokenAddress ?? "").toLowerCase())
      .filter((address: string) => /^0x[a-f0-9]{40}$/.test(address));
    return { tokens, done: tokens.length < limit, source: "birdeye" };
  } catch {
    return { tokens: [], done: true, source: "birdeye" };
  }
}

async function dexScreenerListings(): Promise<string[]> {
  const found = new Set<string>();
  for (const url of [
    "https://api.dexscreener.com/token-profiles/latest/v1",
    "https://api.dexscreener.com/token-boosts/latest/v1",
    "https://api.dexscreener.com/token-boosts/top/v1",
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
      }
    } catch {
      // Coverage still reports whatever listings were reached.
    }
  }
  return [...found];
}
