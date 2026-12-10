import { formatUnits } from "viem";
import { normalizeMyriadOrderStruct, type MyriadOrderStruct } from "@/lib/myriad/orderBookEip712";
import type { MyriadTradingModel } from "@/lib/myriad/claimPlan";

const WAD = BigInt(10) ** BigInt(18);

export type MyriadOrderRowParsed = {
  orderHash: string;
  marketId: number;
  outcomeId: number;
  side: 0 | 1;
  priceWei: string;
  amountWei: string;
  filledAmountWei: string;
  status: string;
  createdAt?: string;
  filledAt?: string | null;
  timeInForce?: string;
  /** The signed struct, needed to cancel (null if the API row is incomplete). */
  order: MyriadOrderStruct | null;
};

function readUintString(v: unknown): string {
  if (typeof v === "string" && /^\d+$/.test(v)) return v;
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return String(Math.trunc(v));
  return "0";
}

function readMarketId(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
  return NaN;
}

/** Parse GET /orders `data[]` entries per Order Book API. */
export function parseMyriadOrdersListPayload(json: unknown): MyriadOrderRowParsed[] {
  if (!json || typeof json !== "object") return [];
  const root = json as Record<string, unknown>;
  const arr = Array.isArray(root.data) ? root.data : Array.isArray(json) ? (json as unknown[]) : [];
  const out: MyriadOrderRowParsed[] = [];
  for (const row of arr) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const order = r.order && typeof r.order === "object" ? (r.order as Record<string, unknown>) : r;
    const hash = typeof r.orderHash === "string" ? r.orderHash : typeof r.hash === "string" ? r.hash : "";
    if (!hash.startsWith("0x")) continue;
    const marketId = readMarketId(order.marketId);
    if (!Number.isFinite(marketId)) continue;
    const outcomeId = typeof order.outcomeId === "number" ? order.outcomeId : Number(order.outcomeId);
    const side = order.side === 1 || order.side === "1" ? 1 : 0;
    out.push({
      orderHash: hash,
      marketId,
      outcomeId: Number.isFinite(outcomeId) ? Math.trunc(outcomeId) : 0,
      side: side as 0 | 1,
      priceWei: readUintString(order.price),
      amountWei: readUintString(order.amount),
      filledAmountWei: readUintString(r.filledAmount),
      status: typeof r.status === "string" ? r.status : "unknown",
      createdAt: typeof r.createdAt === "string" ? r.createdAt : undefined,
      filledAt: r.filledAt === null ? null : typeof r.filledAt === "string" ? r.filledAt : undefined,
      timeInForce: typeof r.timeInForce === "string" ? r.timeInForce : undefined,
      order: normalizeMyriadOrderStruct(order),
    });
  }
  return out;
}

/** Still on the book (open or partly filled), so it can be cancelled. */
export function isMyriadOrderOpen(o: Pick<MyriadOrderRowParsed, "status">): boolean {
  const s = o.status.toLowerCase();
  return s === "open" || s === "partially_filled" || s === "partially-filled" || s === "partial";
}

export function myriadPriceWeiToDecimal(priceWei: string): number {
  try {
    const x = BigInt(priceWei);
    if (x <= BigInt(0)) return 0;
    return Number(x) / Number(WAD);
  } catch {
    return 0;
  }
}

export function myriadShareWeiToNumber(wei: string, decimals = 18): number {
  try {
    return Number(formatUnits(BigInt(wei), decimals));
  } catch {
    return 0;
  }
}

export type MyriadUserMarketPositionRow = {
  /** Unique per row: AMM and order-book markets number their ids separately. */
  key: string;
  marketId: number;
  slug: string;
  title: string;
  state: string;
  yesShares: number;
  noShares: number;
  /** Winnings or voided proceeds to claim (API flags; or a resolved market when the flags are missing). */
  redeemEligible: boolean;
  /** "amm" = PredictionMarket (POST /markets/claim); "ob" = order book (POST /positions/redeem). */
  tradingModel: MyriadTradingModel;
  networkId: number;
  voided: boolean;
  /** Outcomes held (voided AMM markets are claimed one outcome at a time). */
  outcomeIdsHeld: number[];
};

/** GET /users/:address/events row (AMM + on-chain activity). */
export type MyriadUserEventRowParsed = {
  action: string;
  marketTitle: string;
  marketSlug: string;
  marketId: number;
  networkId: number;
  outcomeTitle: string;
  outcomeId: number;
  shares: number;
  value: number;
  timestamp: number;
  blockNumber: number;
};

function numOr0(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function readTimestamp(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
  return 0;
}

/** Parse GET /users/:address/events `data[]`. */
export function parseMyriadUserEventsPayload(json: unknown): MyriadUserEventRowParsed[] {
  if (!json || typeof json !== "object") return [];
  const root = json as Record<string, unknown>;
  const arr = Array.isArray(root.data) ? root.data : [];
  const out: MyriadUserEventRowParsed[] = [];
  for (const row of arr) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const action = typeof r.action === "string" ? r.action : "";
    if (!action) continue;
    const marketId = readMarketId(r.marketId ?? r.market_id);
    if (!Number.isFinite(marketId)) continue;
    const networkId = readMarketId(r.networkId ?? r.network_id);
    const nid = Number.isFinite(networkId) ? networkId : 0;
    const oidRaw = r.outcomeId ?? r.outcome_id;
    const outcomeId =
      typeof oidRaw === "number" && Number.isFinite(oidRaw)
        ? Math.trunc(oidRaw)
        : typeof oidRaw === "string"
          ? parseInt(oidRaw, 10)
          : 0;
    out.push({
      action,
      marketTitle: String(r.marketTitle ?? r.market_title ?? "").trim(),
      marketSlug: String(r.marketSlug ?? r.market_slug ?? "").trim(),
      marketId,
      networkId: nid,
      outcomeTitle: String(r.outcomeTitle ?? r.outcome_title ?? "").trim(),
      outcomeId: Number.isFinite(outcomeId) ? outcomeId : 0,
      shares: numOr0(r.shares),
      value: numOr0(r.value),
      timestamp: readTimestamp(r.timestamp),
      blockNumber: readTimestamp(r.blockNumber ?? r.block_number),
    });
  }
  return out;
}

/**
 * Normalize GET /users/:address/markets (and compatible GET /users/:address/portfolio) payloads —
 * **one row per market** for positions + claim UI.
 *
 * Per Myriad API docs, `GET /users/:address/markets` returns items shaped like:
 * `{ market, portfolio: { positions: [...], liquidity: {...} } }` — shares live under
 * `portfolio.positions`, not top-level `positions`.
 */
export function parseMyriadUserMarketsPayload(json: unknown): MyriadUserMarketPositionRow[] {
  if (!json || typeof json !== "object") return [];
  const root = json as Record<string, unknown>;
  const rawList = Array.isArray(root.data)
    ? root.data
    : Array.isArray(root.markets)
      ? root.markets
      : Array.isArray(root.items)
        ? root.items
        : [];

  type Acc = {
    slug: string;
    title: string;
    state: string;
    yes: number;
    no: number;
    marketId: number;
    tradingModel: MyriadTradingModel;
    networkId: number;
    voided: boolean;
    /** Some position carried winningsToClaim / voidedWinningsToClaim (true or false). */
    flagsSeen: boolean;
    claimFlag: boolean;
    outcomesHeld: Set<number>;
    outcomesVoidedToClaim: Set<number>;
  };
  const byKey = new Map<string, Acc>();

  const readModel = (...vals: unknown[]): MyriadTradingModel | null => {
    for (const v of vals) {
      if (v === "ob" || v === 1 || v === "1") return "ob";
      if (v === "amm" || v === 0 || v === "0") return "amm";
    }
    return null;
  };

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const m = o.market && typeof o.market === "object" ? (o.market as Record<string, unknown>) : o;

    let marketId = readMarketId(m.chainMarketId ?? m.marketId ?? m.id ?? o.marketId ?? o.chainMarketId);
    const slug = String(m.slug ?? o.slug ?? o.marketSlug ?? o.market_slug ?? "").trim();
    const title = String(m.title ?? m.question ?? o.title ?? o.marketTitle ?? o.market_title ?? "").trim();
    const stateRaw = String(m.state ?? m.status ?? o.state ?? "").toLowerCase();

    let yes = numOr0(o.yesShares ?? o.yes_shares ?? o.yesBalance ?? m.yesShares);
    let no = numOr0(o.noShares ?? o.no_shares ?? o.noBalance ?? m.noShares);

    const portfolio = o.portfolio && typeof o.portfolio === "object" ? (o.portfolio as Record<string, unknown>) : null;
    const nestedPositions: unknown[] = portfolio && Array.isArray(portfolio.positions) ? portfolio.positions : [];
    const topPositions = Array.isArray(o.positions) ? o.positions : [];
    const outcomes = Array.isArray(o.outcomes) ? o.outcomes : [];
    // GET /users/:address/portfolio is flat: each item is one position
    const isFlat =
      nestedPositions.length === 0 &&
      topPositions.length === 0 &&
      outcomes.length === 0 &&
      (o.outcomeId != null || o.outcome_id != null);
    const positionRows: unknown[] = isFlat
      ? [o]
      : nestedPositions.length > 0
        ? nestedPositions
        : [...topPositions, ...outcomes];

    let model = readModel(m.tradingModel, m.trading_model, m.executionMode, o.executionMode);
    let networkId = readMarketId(m.networkId ?? m.network_id ?? o.networkId ?? o.network_id);
    let flagsSeen = false;
    let claimFlag = false;
    let voided = m.voided === true;
    const held = new Set<number>();
    const voidedToClaim = new Set<number>();

    for (const p of positionRows) {
      if (!p || typeof p !== "object") continue;
      const pr = p as Record<string, unknown>;
      const pid = readMarketId(pr.marketId ?? pr.market_id);
      if (Number.isFinite(pid) && pid > 0 && (!Number.isFinite(marketId) || marketId <= 0)) marketId = pid;
      model = model ?? readModel(pr.executionMode, pr.tradingModel);
      if (!Number.isFinite(networkId) || networkId <= 0) networkId = readMarketId(pr.networkId ?? pr.network_id);

      const oidRaw = pr.outcomeId ?? pr.outcome_id ?? pr.outcomeIndex;
      const sh = numOr0(pr.shares ?? pr.balance ?? pr.amount);
      let oid: number | null = null;
      if (oidRaw === 1 || oidRaw === "1") oid = 1;
      else if (oidRaw === 0 || oidRaw === "0") oid = 0;
      else if (typeof oidRaw === "number" && Number.isInteger(oidRaw) && oidRaw >= 0) oid = oidRaw;
      if (oid === 1) no += sh;
      else if (oid === 0) yes += sh;
      else if (oid == null && sh > 0) {
        const t = String(pr.outcomeTitle ?? pr.outcome_title ?? "").toLowerCase();
        if (t === "no" || t.startsWith("no ")) no += sh;
        else yes += sh;
      } else if (oid != null && sh > 0) {
        yes += sh; // multi-outcome AMM: other outcomes count with the first column
      }
      if (oid != null && sh > 0) held.add(oid);

      if (typeof pr.winningsToClaim === "boolean" || typeof pr.voidedWinningsToClaim === "boolean") flagsSeen = true;
      // `winningsToClaim` stays true after the claim (live API: claimed: true, winningsClaimed: true), so check both
      if (pr.winningsToClaim === true && pr.winningsClaimed !== true && pr.claimed !== true) claimFlag = true;
      if (pr.voidedWinningsToClaim === true) {
        voided = true;
        if (pr.voidedWinningsClaimed !== true && pr.claimed !== true) {
          claimFlag = true;
          if (oid != null) voidedToClaim.add(oid);
        }
      }
      if (String(pr.status ?? "").toLowerCase() === "voided") voided = true;
    }

    if (!Number.isFinite(marketId) || marketId <= 0) continue;
    const tradingModel: MyriadTradingModel = model ?? "amm";
    const key = `${tradingModel}:${marketId}`;
    const prev = byKey.get(key);
    const flagsOrResolved = flagsSeen ? claimFlag : stateRaw === "resolved";
    const extraFlag = o.redeemable === true || m.redeemable === true || o.canRedeem === true;
    byKey.set(key, {
      slug: slug || prev?.slug || "",
      title: title || prev?.title || slug || `Market #${marketId}`,
      state: stateRaw || prev?.state || "",
      yes: (prev?.yes ?? 0) + yes,
      no: (prev?.no ?? 0) + no,
      marketId,
      tradingModel,
      networkId: Number.isFinite(networkId) && networkId > 0 ? networkId : (prev?.networkId ?? 56),
      voided: voided || !!prev?.voided,
      flagsSeen: flagsSeen || !!prev?.flagsSeen,
      claimFlag: flagsOrResolved || extraFlag || !!prev?.claimFlag,
      outcomesHeld: new Set([...(prev?.outcomesHeld ?? []), ...held]),
      outcomesVoidedToClaim: new Set([...(prev?.outcomesVoidedToClaim ?? []), ...voidedToClaim]),
    });
  }

  const rows: MyriadUserMarketPositionRow[] = [];
  for (const [key, v] of byKey) {
    if (v.yes <= 0 && v.no <= 0) continue;
    const ids = v.outcomesVoidedToClaim.size > 0 ? v.outcomesVoidedToClaim : v.outcomesHeld;
    rows.push({
      key,
      marketId: v.marketId,
      slug: v.slug || String(v.marketId),
      title: v.title,
      state: v.state,
      yesShares: v.yes,
      noShares: v.no,
      redeemEligible: v.claimFlag,
      tradingModel: v.tradingModel,
      networkId: v.networkId,
      voided: v.voided,
      outcomeIdsHeld: [...ids].sort((a, b) => a - b),
    });
  }
  rows.sort((a, b) => b.marketId - a.marketId);
  return rows;
}
