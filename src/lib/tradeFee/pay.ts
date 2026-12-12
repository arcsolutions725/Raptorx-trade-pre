/**
 * Sends RaptorX's fee on a filled prediction-market trade (lib/tradeFee/fee) from the trader's wallet: one token
 * transfer to the fee address, on the chain the trade used, right after the fill, in the same click.
 *
 * A fee that couldn't be sent (refused in the wallet, no gas, the sale's proceeds not there yet) is remembered on
 * this device for this wallet and token, and added to the next fee.
 */
import { Contract, utils, type providers } from "ethers";
import { withTimeout } from "@/lib/wallet/evmChain";
import { tradeFeeConfig, tradeFeeUnits, unitsToUsd, usdToUnits } from "@/lib/tradeFee/fee";

const ERC20 = [
  "function balanceOf(address account) view returns (uint256)",
  "function transfer(address to, uint256 value) returns (bool)",
];
const erc20 = new utils.Interface(ERC20);

export type TradeFeeResult =
  | { status: "off" }
  | { status: "paid"; usd: number; txHash: string; includedEarlier: boolean }
  | { status: "unpaid"; usd: number; reason: string };

type SentTx = { hash: string; wait: (confirmations?: number) => Promise<unknown> };

const owedKey = (chainId: number, token: string, from: string) =>
  `rx:trade-fee-owed:${chainId}:${token.toLowerCase()}:${from.toLowerCase()}`;

function readOwed(key: string): bigint {
  try {
    const v = window.localStorage.getItem(key);
    return v && /^\d+$/.test(v) ? BigInt(v) : BigInt(0);
  } catch {
    return BigInt(0);
  }
}

function writeOwed(key: string, units: bigint) {
  try {
    if (units > BigInt(0)) window.localStorage.setItem(key, units.toString());
    else window.localStorage.removeItem(key);
  } catch {
    /* storage blocked: the shortfall is not carried over */
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function reasonText(e: unknown, gasToken: string): string {
  const msg = e instanceof Error ? (e as { reason?: string }).reason || e.message : String(e);
  if (/user (rejected|denied|cancel|exited|closed)|rejected the request|denied transaction|cancelled|canceled|ACTION_REJECTED/i.test(msg)) {
    return "You cancelled the fee payment in your wallet.";
  }
  if (/insufficient funds|gas required exceeds/i.test(msg)) return `Not enough ${gasToken} for the network fee.`;
  return "The fee payment didn't go through.";
}

type PayArgs = {
  /** The trader's wallet, already on the token's chain (lib/wallet/evmChain moveToChain). */
  signer: providers.JsonRpcSigner;
  chainId: number;
  /** "BNB" / "ETH", for the error text. */
  gasToken: string;
  /** The stablecoin the trade settled in. */
  token: string;
  decimals: number;
  /** What filled, in that stablecoin: spent on a buy, received on a sale. */
  notionalUsd: number;
  /** The address holding the funds when it isn't the signer (a Predict.fun account). */
  from?: string;
  /** Sends the transfer another way (a Predict.fun account's Kernel execute). */
  send?: (token: string, data: string) => Promise<SentTx>;
  /** Sales: how long to wait for the proceeds to arrive before paying with what is there. */
  waitForFundsMs?: number;
};

/** Never throws: the trade before it went through, so a fee problem must not read as a failed trade. */
export async function payTradeFee(args: PayArgs): Promise<TradeFeeResult> {
  const cfg = tradeFeeConfig();
  if (!cfg) return { status: "off" };
  try {
    return await pay(args, cfg);
  } catch {
    const usd = unitsToUsd(tradeFeeUnits(usdToUnits(args.notionalUsd, args.decimals), cfg.bps), args.decimals);
    return { status: "unpaid", usd, reason: "The fee payment didn't go through." };
  }
}

async function pay(args: PayArgs, cfg: NonNullable<ReturnType<typeof tradeFeeConfig>>): Promise<TradeFeeResult> {
  const from = utils.getAddress(args.from ?? (await args.signer.getAddress()));
  const key = owedKey(args.chainId, args.token, from);
  const owed = readOwed(key);
  const due = tradeFeeUnits(usdToUnits(args.notionalUsd, args.decimals), cfg.bps) + owed;
  if (due <= BigInt(0)) return { status: "off" };

  const token = new Contract(args.token, ERC20, args.signer);
  const balanceOf = async (): Promise<bigint | null> => {
    try {
      return BigInt((await token.balanceOf(from)).toString());
    } catch {
      return null; // RPC trouble: try the transfer anyway
    }
  };
  let balance = await balanceOf();
  const deadline = Date.now() + (args.waitForFundsMs ?? 0);
  while (balance !== null && balance < due && Date.now() < deadline) {
    await sleep(1_500);
    balance = await balanceOf();
  }
  const amount = balance !== null && balance < due ? balance : due;
  if (amount <= BigInt(0)) {
    writeOwed(key, due);
    return { status: "unpaid", usd: unitsToUsd(due, args.decimals), reason: "There wasn't enough left in your wallet for the fee." };
  }

  try {
    const data = erc20.encodeFunctionData("transfer", [cfg.recipient, amount.toString()]);
    const tx: SentTx = args.send
      ? await args.send(args.token, data)
      : await args.signer.sendTransaction({ to: args.token, data });
    writeOwed(key, due - amount);
    try {
      await withTimeout(tx.wait(1), 60_000, "slow");
    } catch (e) {
      // still confirming after a minute: counted as paid. A transfer that failed on chain is owed again.
      if (!(e instanceof Error && e.message === "slow")) throw e;
    }
    return { status: "paid", usd: unitsToUsd(amount, args.decimals), txHash: tx.hash, includedEarlier: owed > BigInt(0) };
  } catch (e) {
    writeOwed(key, due);
    return { status: "unpaid", usd: unitsToUsd(due, args.decimals), reason: reasonText(e, args.gasToken) };
  }
}

/** The notice a ticket shows when the fee couldn't be sent (the trade itself went through). */
export function unpaidFeeText(r: Extract<TradeFeeResult, { status: "unpaid" }>): string {
  return `${r.reason} The $${r.usd.toFixed(2)} RaptorX fee will be added to your next trade.`;
}
