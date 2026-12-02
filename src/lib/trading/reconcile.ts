/**
 * Finishes what the browser didn't: a user may close the page after signing, so
 * the confirm call never comes. Every few minutes this
 *  1. settles trades and withdrawals still pending,
 *  2. looks on Base for the transactions of quotes and withdrawals that were
 *     never confirmed, and records them through the same checks as a confirm,
 *  3. drops quotes and prepared withdrawals nobody used.
 * Safe to repeat and to run twice at once: recording is idempotent.
 */
import { TransactionNotFoundError, type Hex } from "viem";
import type { SwapQuote, Withdrawal } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, describeError } from "@/lib/http/apiError";
import type { Address } from "@/lib/contracts/trading";
import { baseClient } from "./chain";
import { forgetViews } from "./portfolio";
import { blockBefore, sentTransactions, type ChainReader, type SentTransaction } from "./sentTransactions";
import { confirmSwap, quoteForVerify } from "./swap";
import { matchTransaction } from "./verify";
import { confirmWithdrawal } from "./withdraw";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The page gets this long to confirm by itself. */
const GRACE_MS = 90_000;
/** A quote's transaction is looked for until this long after the quote. */
const SEND_WINDOW_MS = 30 * MINUTE;
/** Confirming is only possible for a day (see swap.ts and withdraw.ts). */
const LOOKBACK_MS = DAY - 5 * MINUTE;
/** A pending transaction that Base no longer knows after this long was dropped. */
const DROPPED_AFTER_MS = 6 * 60 * MINUTE;
/** Unused quotes are kept for a while for support, then deleted. */
const KEEP_UNUSED_MS = 7 * DAY;

const MAX_ROWS = 4_000;
const MAX_TX_PER_WALLET = 25;
const CONCURRENCY = 3;

export interface ReconcileResult {
  /** Pending rows that reached a final state. */
  settled: number;
  /** Trades and withdrawals found on Base that were never confirmed. */
  recovered: number;
  /** Marked failed: their transaction disappeared. */
  dropped: number;
  wallets: number;
  failed: number;
  pruned: number;
  /** False when the time ran out; the next run continues. */
  finished: boolean;
}

/** Base reads, with blocks remembered for one run. */
export function chainReader(): ChainReader {
  const c = baseClient();
  const headers = new Map<bigint, ReturnType<ChainReader["header"]>>();
  let latest: ReturnType<ChainReader["latest"]> | null = null;
  return {
    // A few blocks behind the tip, so every RPC node has them.
    latest: () =>
      (latest ??= c
        .getBlockNumber({ cacheTime: 0 })
        .then((n) => c.getBlock({ blockNumber: n - BigInt(25) }))
        .then((b) => ({ number: b.number, timestamp: Number(b.timestamp) }))),
    header: (number) => {
      let hit = headers.get(number);
      if (!hit) {
        hit = c.getBlock({ blockNumber: number }).then((b) => ({ number: b.number, timestamp: Number(b.timestamp) }));
        headers.set(number, hit);
      }
      return hit;
    },
    nonceAt: (address, blockNumber) => c.getTransactionCount({ address, blockNumber }),
    transactions: async (blockNumber) => {
      const b = await c.getBlock({ blockNumber, includeTransactions: true });
      return b.transactions.map((t) => ({
        hash: t.hash,
        from: t.from,
        to: t.to,
        input: t.input,
        value: t.value,
        chainId: t.chainId ?? null,
        blockNumber,
      }));
    },
  };
}

interface Found {
  kind: "swap" | "withdrawal";
  id: string;
  userId: string;
  txHash: Hex;
}

/** Pairs a wallet's transactions with what it was asked to sign; each is used once. */
export function pairTransactions(
  transactions: readonly SentTransaction[],
  quotes: readonly SwapQuote[],
  withdrawals: readonly Withdrawal[],
): Found[] {
  const out: Found[] = [];
  const used = new Set<string>();
  const oldestFirst = <T extends { createdAt: Date }>(rows: readonly T[]) =>
    [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const swaps = oldestFirst(quotes);
  const sends = oldestFirst(withdrawals);
  for (const tx of transactions) {
    const q = swaps.find((r) => !used.has(r.id) && matchTransaction(quoteForVerify(r), tx).ok);
    const w = q ? undefined : sends.find((r) => !used.has(r.id) && matchTransaction(r, tx).ok);
    const row = q ?? w;
    if (!row) continue;
    used.add(row.id);
    out.push({ kind: q ? "swap" : "withdrawal", id: row.id, userId: row.userId, txHash: tx.hash });
  }
  return out;
}

type Outcome = "done" | "pending" | "refused";

async function record(f: Found): Promise<Outcome> {
  try {
    const res =
      f.kind === "swap" ? await confirmSwap(f.userId, f.id, f.txHash) : await confirmWithdrawal(f.userId, f.id, f.txHash);
    if (res.status === "confirmed") forgetViews(f.userId);
    return res.status === "pending" ? "pending" : "done";
  } catch (err) {
    // e.g. the transaction is already recorded for another quote.
    if (err instanceof ApiError && err.status < 500) return "refused";
    throw err;
  }
}

async function isGone(hash: Hex): Promise<boolean> {
  try {
    await baseClient().getTransaction({ hash });
    return false;
  } catch (err) {
    if (err instanceof TransactionNotFoundError) return true;
    throw err;
  }
}

const DROPPED = "The transaction never made it onto Base.";

export async function reconcile(budgetMs: number, now = new Date()): Promise<ReconcileResult> {
  const deadline = Date.now() + budgetMs;
  const left = () => Date.now() < deadline;
  const r: ReconcileResult = { settled: 0, recovered: 0, dropped: 0, wallets: 0, failed: 0, pruned: 0, finished: true };
  const ago = (ms: number) => new Date(now.getTime() - ms);

  async function each<T>(items: readonly T[], what: string, fn: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    await Promise.all(
      Array.from({ length: CONCURRENCY }, async () => {
        while (next < items.length) {
          if (!left()) {
            r.finished = false;
            return;
          }
          const item = items[next++];
          try {
            await fn(item);
          } catch (err) {
            r.failed += 1;
            console.warn(`[reconcile] ${what} failed:`, describeError(err));
          }
        }
      }),
    );
  }

  /* 1. pending -> final */
  const [trades, sends] = await Promise.all([
    prisma.trade.findMany({
      where: { status: "PENDING", quoteId: { not: null }, createdAt: { lt: ago(30_000) } },
      orderBy: { createdAt: "asc" },
      take: MAX_ROWS,
      select: { id: true, userId: true, quoteId: true, txHash: true, createdAt: true },
    }),
    prisma.withdrawal.findMany({
      where: { status: "PENDING", txHash: { not: null }, sentAt: { lt: ago(30_000) } },
      orderBy: { createdAt: "asc" },
      take: MAX_ROWS,
      select: { id: true, userId: true, txHash: true, createdAt: true },
    }),
  ]);
  await each(trades, "pending trade", async (t) => {
    const out = await record({ kind: "swap", id: t.quoteId!, userId: t.userId, txHash: t.txHash as Hex });
    if (out === "done") r.settled += 1;
    else if (t.createdAt < ago(DROPPED_AFTER_MS) && (await isGone(t.txHash as Hex))) {
      r.dropped += (
        await prisma.trade.updateMany({
          where: { id: t.id, status: "PENDING" },
          data: { status: "FAILED", failureReason: DROPPED, confirmedAt: new Date() },
        })
      ).count;
    }
  });
  await each(sends, "pending withdrawal", async (w) => {
    const out = await record({ kind: "withdrawal", id: w.id, userId: w.userId, txHash: w.txHash as Hex });
    if (out === "done") r.settled += 1;
    else if (w.createdAt < ago(DROPPED_AFTER_MS) && (await isGone(w.txHash as Hex))) {
      r.dropped += (
        await prisma.withdrawal.updateMany({
          where: { id: w.id, status: "PENDING" },
          data: { status: "FAILED", failureReason: DROPPED, confirmedAt: new Date() },
        })
      ).count;
    }
  });

  /* 2. never confirmed */
  const open = { scannedAt: null, createdAt: { gt: ago(LOOKBACK_MS), lt: ago(GRACE_MS) } };
  const [quotes, prepared] = await Promise.all([
    prisma.swapQuote.findMany({ where: { ...open, trade: { is: null } }, orderBy: { createdAt: "asc" }, take: MAX_ROWS }),
    prisma.withdrawal.findMany({ where: { ...open, status: "PREPARED" }, orderBy: { createdAt: "asc" }, take: MAX_ROWS }),
  ]);
  const byWallet = new Map<string, { quotes: SwapQuote[]; withdrawals: Withdrawal[] }>();
  const group = (wallet: string) => {
    let g = byWallet.get(wallet);
    if (!g) byWallet.set(wallet, (g = { quotes: [], withdrawals: [] }));
    return g;
  };
  for (const q of quotes) group(q.walletAddress).quotes.push(q);
  for (const w of prepared) group(w.walletAddress).withdrawals.push(w);

  if (byWallet.size) {
    const reader = chainReader();
    let tip: Awaited<ReturnType<ChainReader["latest"]>> | null = null;
    try {
      tip = await reader.latest();
    } catch (err) {
      r.failed += 1;
      console.warn("[reconcile] Base is unavailable:", describeError(err));
    }
    if (tip) {
      const tipMs = tip.timestamp * 1000;
      const tipNumber = tip.number;
      await each([...byWallet], "wallet scan", async ([wallet, rows]) => {
        const times = [...rows.quotes, ...rows.withdrawals].map((x) => x.createdAt.getTime());
        const first = Math.min(...times);
        const last = Math.max(...times) + SEND_WINDOW_MS;
        // Whole minutes, so wallets share block lookups. 5 s: clocks differ a little.
        const from = await blockBefore(reader, Math.floor((first - 5_000) / MINUTE) * 60);
        const to = last >= tipMs ? tipNumber : await blockBefore(reader, Math.ceil(last / MINUTE) * 60 + 1);
        const found = await sentTransactions(reader, wallet as Address, from, to, MAX_TX_PER_WALLET);
        if (!found.complete) console.warn("[reconcile] a wallet sent more transactions than one run reads");
        let retry = false;
        for (const f of pairTransactions(found.transactions, rows.quotes, rows.withdrawals)) {
          const out = await record(f);
          if (out === "done") r.recovered += 1;
          if (out === "pending") retry = true;
        }
        r.wallets += 1;
        if (retry) return;
        // Rows whose whole window has been read are done for good.
        const doneBefore = new Date(tipMs - SEND_WINDOW_MS);
        const ids = (list: { id: string; createdAt: Date }[]) => list.filter((x) => x.createdAt < doneBefore).map((x) => x.id);
        const [q, w] = [ids(rows.quotes), ids(rows.withdrawals)];
        if (q.length) await prisma.swapQuote.updateMany({ where: { id: { in: q } }, data: { scannedAt: new Date() } });
        if (w.length) await prisma.withdrawal.updateMany({ where: { id: { in: w } }, data: { scannedAt: new Date() } });
      });
    }
  }
  if (quotes.length === MAX_ROWS || prepared.length === MAX_ROWS) r.finished = false;

  /* 3. clean up */
  const [oldQuotes, oldPrepared] = await Promise.all([
    prisma.swapQuote.deleteMany({ where: { trade: { is: null }, createdAt: { lt: ago(KEEP_UNUSED_MS) } } }),
    prisma.withdrawal.deleteMany({ where: { status: "PREPARED", createdAt: { lt: ago(KEEP_UNUSED_MS) } } }),
  ]);
  r.pruned = oldQuotes.count + oldPrepared.count;
  return r;
}
