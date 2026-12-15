/**
 * Any-coin deposits: what the three API routes do (src/app/api/deposits/convert).
 * Server only. The server reads balances, gets and checks Relay's quote, and
 * records each conversion; only the user's own wallet ever sends anything.
 *
 * One conversion per coin at a time: DepositConversion.inflightKey is unique
 * while a conversion runs, so a second tab or device gets 409 IN_PROGRESS.
 * A coin that failed is not tried again until its cool-down ends.
 */
import { Prisma, type DepositConversion, type DepositConversionStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, describeError } from "@/lib/http/apiError";
import type { Address } from "@/lib/contracts/trading";
import {
  assertConvertQuote,
  type AnyDepositConversion,
  type AnyDepositHolding,
  type AnyDepositState,
  type ConversionStatus,
  type ConvertFailCode,
  type ConvertQuote,
  type ConvertStatus,
} from "@/lib/contracts/anyDeposit";
import { requireActiveWallet } from "@/lib/trading/wallets";
import { ORIGIN_CHAINS, isKeptToken, originChain, tokenKey, txUrl } from "./chains";
import { CONVERT_FEE_BPS, CONVERT_FLAT_FEE_USD, CONVERT_MIN_ACCEPT_USD, CONVERT_MIN_USD, convertFee } from "./fee";
import { convertibleAmount, usdOf } from "./holdings";
import { RelayQuoteError, planFromRelayQuote, quoteUsdIn, relayErrorKind, relayStatusOf, type RelayExpect } from "./relayQuote";
import {
  anyDepositConfigured,
  depositFeeRecipient,
  depositTxReverted,
  forgetScan,
  relayQuote,
  relayQuoteBody,
  relayStatus,
  scanWallet,
} from "./server";

const MIN = 60_000;
/** How long a coin waits after a failed try. */
const COOLDOWN_MS: Record<ConvertFailCode, number> = {
  "no-route": 24 * 60 * MIN,
  "too-small": 6 * 60 * MIN,
  gas: 30 * MIN,
  send: 15 * MIN,
  expired: 2 * MIN,
  relay: 30 * MIN,
};
/** Quoted but never sent: given up after this (Relay quotes don't last longer). */
const PENDING_TTL_MS = 5 * MIN;
/** Sent but Relay never filled or refunded: marked failed after this (fills take about a minute). */
const SENT_TTL_MS = 3 * 60 * MIN;
const FAIL_CODES = new Set<string>(Object.keys(COOLDOWN_MS));

const failCodeOf = (row: Pick<DepositConversion, "failCode">): ConvertFailCode | null =>
  row.failCode && FAIL_CODES.has(row.failCode) ? (row.failCode as ConvertFailCode) : null;

const STATUS: Record<DepositConversionStatus, ConversionStatus> = {
  PENDING: "pending",
  SENT: "sent",
  SUCCESS: "success",
  FAILED: "failed",
  REFUNDED: "refunded",
};

function viewOf(row: DepositConversion): AnyDepositConversion {
  return {
    id: row.id,
    chainId: row.chainId,
    chainName: originChain(row.chainId)?.name ?? `Chain ${row.chainId}`,
    token: row.tokenAddress === "native" ? null : (row.tokenAddress as Address),
    symbol: row.tokenSymbol,
    decimals: row.tokenDecimals,
    amount: row.amountRaw,
    amountUsd: row.amountUsd,
    feeUsd: row.feeUsd,
    ethOut: row.ethOutRaw,
    ethOutUsd: row.ethOutUsd,
    status: STATUS[row.status],
    failCode: failCodeOf(row),
    depositTxUrl: row.depositTxHash ? txUrl(row.chainId, row.depositTxHash) : null,
    fillTxUrl: row.fillTxHash ? txUrl(8453, row.fillTxHash) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function finish(id: string, status: "SUCCESS" | "FAILED" | "REFUNDED", data: Prisma.DepositConversionUpdateInput = {}) {
  return prisma.depositConversion.update({ where: { id }, data: { ...data, status, inflightKey: null } });
}

/**
 * Brings a running conversion up to date from Relay. Also ends conversions
 * left behind: quoted and never sent, or sent and never filled.
 */
async function refresh(row: DepositConversion): Promise<DepositConversion> {
  if (row.status !== "PENDING" && row.status !== "SENT") return row;
  const age = Date.now() - row.createdAt.getTime();
  if (!row.relayRequestId) {
    // the quote never completed (the server stopped half way)
    return age > 2 * MIN ? finish(row.id, "FAILED", { failCode: "expired" }) : row;
  }
  const json = await relayStatus(row.relayRequestId);
  const st = json ? relayStatusOf(json) : null;
  // Relay's own record of the deposit transaction wins over the hash the browser reported
  if (st?.state === "success") {
    forgetScan(row.walletAddress);
    return finish(row.id, "SUCCESS", { fillTxHash: st.fillTx, depositTxHash: st.inTxs[0] ?? row.depositTxHash });
  }
  if (st?.state === "refund") {
    forgetScan(row.walletAddress);
    return finish(row.id, "REFUNDED", { failCode: "relay", depositTxHash: st.inTxs[0] ?? row.depositTxHash });
  }
  if (st?.state === "pending" && row.status === "PENDING") {
    return prisma.depositConversion.update({ where: { id: row.id }, data: { status: "SENT", depositTxHash: st.inTxs[0] ?? row.depositTxHash } });
  }
  // the deposit failed on its network (e.g. out of gas): Relay never got it, so end it now and let it be
  // tried again, instead of "Converting" until SENT_TTL_MS
  if (row.depositTxHash && st?.state !== "pending" && (await depositTxReverted(row.chainId, row.depositTxHash))) {
    return finish(row.id, "FAILED", { failCode: "send" });
  }
  if (row.status === "PENDING" && age > PENDING_TTL_MS && st?.state !== "pending") {
    return finish(row.id, "FAILED", { failCode: "expired" });
  }
  if (row.status === "SENT" && age > SENT_TTL_MS) return finish(row.id, "FAILED", { failCode: "relay" });
  if (st?.state === "failure" && age > 30 * MIN) return finish(row.id, "FAILED", { failCode: "relay" });
  return row;
}

const baseState = () => ({
  minUsd: CONVERT_MIN_USD,
  flatFeeUsd: CONVERT_FLAT_FEE_USD,
  feeBps: CONVERT_FEE_BPS,
  chains: ORIGIN_CHAINS.map((c) => ({ id: c.id, name: c.name, nativeSymbol: c.nativeSymbol, sponsored: c.sponsored })),
});

/** GET: the coins found on other networks and the latest conversions. */
export async function anyDepositState(userId: string): Promise<AnyDepositState> {
  if (!anyDepositConfigured()) {
    return { enabled: false, wallet: null, holdings: [], conversions: [], unreadChains: [], ...baseState() };
  }
  const wallet = (await requireActiveWallet(userId)).toLowerCase() as Address;

  // conversions still running (e.g. the tab closed half way): at most 3 Relay reads per call
  const running = await prisma.depositConversion.findMany({
    where: { userId, status: { in: ["PENDING", "SENT"] } },
    orderBy: { createdAt: "asc" },
    take: 3,
  });
  for (const r of running) {
    try {
      await refresh(r);
    } catch (err) {
      console.warn("[any-deposit] refresh failed:", describeError(err));
    }
  }

  const [scan, rows] = await Promise.all([
    scanWallet(wallet),
    prisma.depositConversion.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 40 }),
  ]);

  const now = Date.now();
  const holdings: AnyDepositHolding[] = [];
  for (const c of scan.coins) {
    const chain = originChain(c.chainId);
    if (!chain) continue;
    const amount = convertibleAmount(c.balance, c.token === null, chain.sponsored ? undefined : chain.gasReserve);
    if (amount <= BigInt(0)) continue;
    const usd = usdOf(amount, c.decimals, c.priceUsd);
    // unpriced coins are left alone: there's no way to tell them from airdropped spam
    if (usd === null) continue;
    const key = tokenKey(c.token);
    const last = rows.find((r) => r.walletAddress === wallet && r.chainId === c.chainId && r.tokenAddress === key);

    let status: AnyDepositHolding["status"] = "ready";
    let failCode: ConvertFailCode | null = null;
    let retryAt: string | null = null;
    if (last?.inflightKey) {
      status = "converting";
    } else if (last && (last.status === "FAILED" || last.status === "REFUNDED")) {
      failCode = failCodeOf(last) ?? "relay";
      const until = last.updatedAt.getTime() + COOLDOWN_MS[failCode];
      if (until > now) {
        status = "failed";
        retryAt = new Date(until).toISOString();
      }
    } else if (last?.status === "SUCCESS" && now - last.updatedAt.getTime() < 2 * MIN) {
      continue; // just converted: the balance read is a moment behind
    }
    if (status === "ready") {
      if (usd < CONVERT_MIN_ACCEPT_USD) status = "small";
      else if (!chain.sponsored && c.token !== null && (scan.nativeBalances.get(chain.id) ?? BigInt(0)) < (chain.gasReserve ?? BigInt(0)) / BigInt(4)) {
        status = "needs-gas";
      }
    }
    holdings.push({
      chainId: c.chainId,
      chainName: chain.name,
      token: c.token,
      symbol: c.symbol,
      name: c.name,
      decimals: c.decimals,
      balance: c.balance.toString(),
      amount: amount.toString(),
      usd: Math.round(usd * 100) / 100,
      logo: c.logo,
      status,
      failCode: status === "failed" ? failCode : null,
      retryAt,
    });
  }
  holdings.sort((a, b) => (b.usd ?? 0) - (a.usd ?? 0));

  return {
    enabled: true,
    wallet,
    holdings: holdings.slice(0, 30),
    conversions: rows.slice(0, 10).map(viewOf),
    unreadChains: scan.unread,
    ...baseState(),
  };
}

const sanitizeSymbol = (v: unknown) =>
  typeof v === "string" ? v.replace(/[^\p{L}\p{N}._\-+$]/gu, "").slice(0, 16) || "coin" : "coin";

/** POST quote: Relay's transaction(s) for converting one coin, with the fee, checked. */
export async function quoteConversion(
  userId: string,
  req: { chainId: number; token: Address | null; amount: string; retry?: boolean },
): Promise<ConvertQuote> {
  const recipient = depositFeeRecipient();
  if (!anyDepositConfigured() || !recipient) {
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Converting deposits isn't switched on yet.");
  }
  const chain = originChain(req.chainId);
  if (!chain) throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", { chainId: "Not a supported network" });
  if (isKeptToken(req.chainId, req.token)) {
    throw new ApiError(403, "TOKEN_BLOCKED", "This coin is kept as it is: it's your prediction-market cash.");
  }
  const wallet = (await requireActiveWallet(userId)).toLowerCase() as Address;
  const key = tokenKey(req.token);
  const inflightKey = `${wallet}:${req.chainId}:${key}`;

  // a conversion of this coin left behind ends first; one still running blocks this one
  const holder = await prisma.depositConversion.findUnique({ where: { inflightKey } });
  if (holder) await refresh(holder);

  const last = await prisma.depositConversion.findFirst({
    where: { walletAddress: wallet, chainId: req.chainId, tokenAddress: key, inflightKey: null },
    orderBy: { createdAt: "desc" },
  });
  // the wait after a failed try; "Try now" (retry) skips it, rate-limited in the route
  if (last && !req.retry && (last.status === "FAILED" || last.status === "REFUNDED")) {
    const code = failCodeOf(last) ?? "relay";
    if (last.updatedAt.getTime() + COOLDOWN_MS[code] > Date.now()) {
      throw new ApiError(409, "IN_PROGRESS", "This coin was tried a moment ago. It will be tried again later.");
    }
  }

  let row: DepositConversion;
  try {
    row = await prisma.depositConversion.create({
      data: {
        userId,
        walletAddress: wallet,
        chainId: req.chainId,
        tokenAddress: key,
        tokenSymbol: req.token ? "coin" : chain.nativeSymbol,
        tokenDecimals: req.token ? 0 : 18,
        amountRaw: req.amount,
        inflightKey,
      },
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      throw new ApiError(409, "IN_PROGRESS", "This coin is already being converted.");
    }
    throw err;
  }

  const fail = async (code: ConvertFailCode, error: ApiError): Promise<never> => {
    await finish(row.id, "FAILED", { failCode: code }).catch(() => undefined);
    throw error;
  };
  const relayFailed = (status: number, json: unknown) => {
    const kind = relayErrorKind(status, json);
    if (kind === "no-route") return fail("no-route", new ApiError(422, "INSUFFICIENT_LIQUIDITY", "There's no buyer for this coin right now."));
    if (kind === "too-small") return fail("too-small", new ApiError(422, "AMOUNT_TOO_SMALL", `Under the $${CONVERT_MIN_USD} minimum.`));
    console.warn(`[any-deposit] Relay ${status}:`, JSON.stringify(json ?? null).slice(0, 300));
    return fail("relay", new ApiError(503, "UPSTREAM_UNAVAILABLE", "The converter is busy. It will try again shortly."));
  };

  try {
    const want: RelayExpect = { wallet, chainId: req.chainId, token: req.token, amount: req.amount };

    // 1. price it (no fee), to know the dollar value the fee is based on
    const priced = await relayQuote(relayQuoteBody(want));
    if (priced.status !== 200) return await relayFailed(priced.status, priced.json);
    const usdIn = quoteUsdIn(priced.json);
    if (usdIn === null) return await relayFailed(502, priced.json);
    if (usdIn < CONVERT_MIN_ACCEPT_USD) {
      return await fail("too-small", new ApiError(422, "AMOUNT_TOO_SMALL", `Under the $${CONVERT_MIN_USD} minimum.`));
    }
    const fee = convertFee(usdIn);

    // 2. the quote to sign, with the fee as a Relay app fee
    const final = await relayQuote(relayQuoteBody(want, { recipient, bps: fee.bps }));
    if (final.status !== 200) return await relayFailed(final.status, final.json);
    const plan = planFromRelayQuote(final.json, want);
    if (plan.appFeeUsd === null || plan.appFeeUsd < fee.feeUsd * 0.8) {
      // never convert without the fee (e.g. Relay ignoring it on some route)
      console.warn("[any-deposit] Relay left out the app fee:", plan.appFeeUsd, "expected", fee.feeUsd);
      return await fail("relay", new ApiError(503, "UPSTREAM_UNAVAILABLE", "The converter is busy. It will try again shortly."));
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cur = (final.json as any)?.details?.currencyIn?.currency;
    const decimals = Number.isInteger(cur?.decimals) && cur.decimals >= 0 && cur.decimals <= 36 ? cur.decimals : 18;
    const symbol = req.token ? sanitizeSymbol(cur?.symbol) : chain.nativeSymbol;

    const quote: ConvertQuote = {
      id: row.id,
      requestId: plan.requestId,
      wallet,
      chainId: req.chainId,
      token: req.token,
      symbol,
      decimals,
      amount: req.amount,
      usdIn: Math.round(plan.usdIn * 100) / 100,
      feeUsd: Math.round(plan.appFeeUsd * 100) / 100,
      ethOut: plan.ethOut,
      ethOutUsd: plan.ethOutUsd,
      approval: plan.approval,
      deposit: plan.deposit,
      sponsored: chain.sponsored,
    };
    assertConvertQuote(quote, wallet); // the same check the browser runs before signing

    await prisma.depositConversion.update({
      where: { id: row.id },
      data: {
        tokenSymbol: symbol,
        tokenDecimals: decimals,
        amountUsd: quote.usdIn,
        feeUsd: quote.feeUsd,
        feeBps: fee.bps,
        ethOutRaw: plan.ethOut,
        ethOutUsd: plan.ethOutUsd,
        relayRequestId: plan.requestId,
      },
    });
    return quote;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof RelayQuoteError || err instanceof Error) {
      console.error("[any-deposit] quote rejected:", describeError(err));
      return await fail("relay", new ApiError(502, "UPSTREAM_UNAVAILABLE", "The converter sent an unexpected answer. It will try again later."));
    }
    throw err;
  }
}

/** POST status: record what the wallet did, then Relay's progress. */
export async function conversionStatus(
  userId: string,
  req: { id: string; txHash?: string; failed?: "gas" | "send" },
): Promise<ConvertStatus> {
  let row = await prisma.depositConversion.findFirst({ where: { id: req.id, userId } });
  if (!row) throw new ApiError(404, "NOT_FOUND", "Conversion not found.");

  if (row.status === "PENDING") {
    if (req.failed) {
      row = await finish(row.id, "FAILED", { failCode: req.failed });
    } else if (req.txHash) {
      row = await prisma.depositConversion.update({ where: { id: row.id }, data: { status: "SENT", depositTxHash: req.txHash } });
    }
  }
  row = await refresh(row);
  return {
    id: row.id,
    status: STATUS[row.status],
    failCode: failCodeOf(row),
    ethOut: row.ethOutRaw,
    fillTxUrl: row.fillTxHash ? txUrl(8453, row.fillTxHash) : null,
  };
}
