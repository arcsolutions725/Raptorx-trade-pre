/**
 * Finds the transactions a wallet sent in a stretch of Base's history, from the
 * wallet's transaction count (nonce): it goes up by one per transaction sent,
 * so a binary search finds each one's block. Works for ETH sends and failed
 * swaps too, which leave no token logs, and can't be fooled by a token that
 * emits fake logs. No block time is assumed.
 */
import type { Address, Hex } from "viem";

export interface SentTransaction {
  hash: Hex;
  from: string;
  to: string | null;
  input: Hex;
  value: bigint;
  chainId?: number | null;
  blockNumber: bigint;
}

export interface BlockHeader {
  number: bigint;
  /** Unix seconds. */
  timestamp: number;
}

/** The chain reads this needs (injected, so the searches are unit-tested). */
export interface ChainReader {
  latest(): Promise<BlockHeader>;
  header(number: bigint): Promise<BlockHeader>;
  nonceAt(wallet: Address, number: bigint): Promise<number>;
  transactions(number: bigint): Promise<SentTransaction[]>;
}

const ONE = BigInt(1);

/** The highest block mined before `ts` (unix seconds). The latest block when all are. */
export async function blockBefore(reader: ChainReader, ts: number): Promise<bigint> {
  let hi = await reader.latest();
  if (hi.timestamp < ts) return hi.number;
  // Walk back in growing steps until a block before ts is found.
  let step = BigInt(2_048);
  let lo: BlockHeader;
  for (;;) {
    const n = hi.number > step ? hi.number - step : BigInt(0);
    const b = await reader.header(n);
    if (b.timestamp < ts) {
      lo = b;
      break;
    }
    if (n === BigInt(0)) return BigInt(0);
    hi = b;
    step *= BigInt(4);
  }
  // lo < ts <= hi. Interpolate, with every other step a plain bisection.
  for (let i = 0; hi.number - lo.number > ONE; i++) {
    const span = hi.number - lo.number;
    let n: bigint;
    if (i % 2 === 0 && hi.timestamp > lo.timestamp) {
      const part = ((ts - lo.timestamp) * 1_000_000) / (hi.timestamp - lo.timestamp);
      n = lo.number + (span * BigInt(Math.floor(part))) / BigInt(1_000_000);
    } else {
      n = lo.number + span / BigInt(2);
    }
    if (n <= lo.number) n = lo.number + ONE;
    if (n >= hi.number) n = hi.number - ONE;
    const b = await reader.header(n);
    if (b.timestamp < ts) lo = b;
    else hi = b;
  }
  return lo.number;
}

/**
 * Transactions `wallet` sent in blocks (afterBlock, toBlock], oldest first, at
 * most `limit`. `complete` is false when there were more.
 */
export async function sentTransactions(
  reader: ChainReader,
  wallet: Address,
  afterBlock: bigint,
  toBlock: bigint,
  limit: number,
): Promise<{ transactions: SentTransaction[]; complete: boolean }> {
  if (toBlock <= afterBlock) return { transactions: [], complete: true };
  const [n0, n1] = await Promise.all([reader.nonceAt(wallet, afterBlock), reader.nonceAt(wallet, toBlock)]);
  const out: SentTransaction[] = [];
  const w = wallet.toLowerCase();

  const search = async (lo: bigint, nLo: number, hi: bigint, nHi: number): Promise<void> => {
    if (nLo >= nHi || out.length >= limit) return;
    if (hi - lo === ONE) {
      for (const tx of await reader.transactions(hi)) if (tx.from.toLowerCase() === w) out.push(tx);
      return;
    }
    const mid = lo + (hi - lo) / BigInt(2);
    const nMid = await reader.nonceAt(wallet, mid);
    await search(lo, nLo, mid, nMid);
    await search(mid, nMid, hi, nHi);
  };
  await search(afterBlock, n0, toBlock, n1);
  return { transactions: out.slice(0, limit), complete: n1 - n0 <= limit };
}
