import { BigNumber, Contract, constants, utils, type providers } from "ethers";
import {
  PREDICT_FUN_ADDRESSES_BY_CHAIN_ID,
  predictFunConditionalTokensAddress,
  predictFunExchangeAddress,
  predictFunNegRiskAdapterAddress,
  type PredictFunChainId,
  type PredictFunMarketFlags,
} from "@/lib/predictfun/orderEip712";
import {
  encodePredictFunKernelExecution,
  PREDICT_FUN_KERNEL_EXEC_MODE,
  PREDICT_FUN_KERNEL_EXECUTE_ABI,
} from "@/lib/predictfun/predictFunKernel";
import { assertNoPendingPredictFunTx, waitForPredictFunTx } from "@/lib/predictfun/predictFunTx";

const ERC20_ABI = [
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 value) returns (bool)",
];

const ERC1155_ABI = [
  "function isApprovedForAll(address account, address operator) view returns (bool)",
  "function setApprovalForAll(address operator, bool approved)",
];

/**
 * Sends `inner` to `token` from the owner: directly from the wallet, or through the Predict account (Kernel execute)
 * when the owner is that account. Waits a bounded time; a slow approval is remembered so the next click checks it
 * instead of sending a second one.
 */
async function sendApproval(args: {
  signer: providers.JsonRpcSigner;
  owner: string;
  token: string;
  inner: string;
  predictAccount: string | null;
  direct: () => Promise<{ hash: string; wait: (n?: number) => Promise<providers.TransactionReceipt> }>;
  pendingKey: string;
}): Promise<void> {
  const viaAccount = !!args.predictAccount && args.owner.toLowerCase() === args.predictAccount.toLowerCase();
  const tx = viaAccount
    ? await new Contract(args.predictAccount!, PREDICT_FUN_KERNEL_EXECUTE_ABI, args.signer).execute(
        PREDICT_FUN_KERNEL_EXEC_MODE,
        encodePredictFunKernelExecution(args.token, args.inner)
      )
    : await args.direct();
  await waitForPredictFunTx(tx, { what: "approval", pendingKey: args.pendingKey });
}

async function ensureErc20Allowance(
  signer: providers.JsonRpcSigner,
  owner: string,
  token: string,
  spender: string,
  needed: BigNumber,
  predictAccount: string | null
): Promise<void> {
  const pendingKey = `erc20:${owner}:${token}:${spender}`.toLowerCase();
  await assertNoPendingPredictFunTx(pendingKey, "USDT approval", (h) => signer.provider.getTransactionReceipt(h));
  const tokenC = new Contract(token, ERC20_ABI, signer);
  const allowance: BigNumber = await tokenC.allowance(owner, spender);
  if (allowance.gte(needed)) return;
  await sendApproval({
    signer,
    owner,
    token,
    inner: new utils.Interface(ERC20_ABI).encodeFunctionData("approve", [spender, constants.MaxUint256]),
    predictAccount,
    direct: () => tokenC.approve(spender, constants.MaxUint256),
    pendingKey,
  });
}

async function ensureErc1155Approval(
  signer: providers.JsonRpcSigner,
  owner: string,
  token: string,
  operator: string,
  predictAccount: string | null
): Promise<void> {
  const pendingKey = `erc1155:${owner}:${token}:${operator}`.toLowerCase();
  await assertNoPendingPredictFunTx(pendingKey, "share approval", (h) => signer.provider.getTransactionReceipt(h));
  const tokenC = new Contract(token, ERC1155_ABI, signer);
  const approved: boolean = await tokenC.isApprovedForAll(owner, operator);
  if (approved) return;
  await sendApproval({
    signer,
    owner,
    token,
    inner: new utils.Interface(ERC1155_ABI).encodeFunctionData("setApprovalForAll", [operator, true]),
    predictAccount,
    direct: () => tokenC.setApprovalForAll(operator, true),
    pendingKey,
  });
}

/**
 * Outcome tokens for the market's NegRiskAdapter. Negative-risk markets need it to sell ("the exchange moves your
 * outcome tokens through it") and to redeem (dev.predict.fun/trading/approvals); it was never set.
 */
export async function ensurePredictFunNegRiskAdapterApproval(args: {
  signer: providers.JsonRpcSigner;
  chainId: PredictFunChainId;
  owner: string;
  isYieldBearing: boolean;
  predictAccount: string | null;
}): Promise<void> {
  const ctf = predictFunConditionalTokensAddress(args.chainId, { isNegRisk: true, isYieldBearing: args.isYieldBearing });
  await ensureErc1155Approval(
    args.signer,
    utils.getAddress(args.owner),
    ctf,
    predictFunNegRiskAdapterAddress(args.chainId, args.isYieldBearing),
    args.predictAccount ? utils.getAddress(args.predictAccount) : null
  );
}

/** USDT (buy) and conditional tokens (sell) approvals for maker address (EOA or Predict Account). */
export async function ensurePredictFunTradeApprovals(args: {
  signer: providers.JsonRpcSigner;
  chainId: PredictFunChainId;
  maker: string;
  marketFlags: PredictFunMarketFlags;
  side: "buy" | "sell";
  neededUsdtWei: BigNumber;
  predictAccount: string | null;
}): Promise<void> {
  const maker = utils.getAddress(args.maker);
  const exchange = predictFunExchangeAddress(args.chainId, args.marketFlags);
  const usdt = PREDICT_FUN_ADDRESSES_BY_CHAIN_ID[args.chainId].USDT;
  const ctf = predictFunConditionalTokensAddress(args.chainId, args.marketFlags);
  const predictAccount = args.predictAccount
    ? utils.getAddress(args.predictAccount)
    : null;

  if (args.side === "buy") {
    await ensureErc20Allowance(
      args.signer,
      maker,
      usdt,
      exchange,
      args.neededUsdtWei,
      predictAccount
    );
    return;
  }

  await ensureErc1155Approval(
    args.signer,
    maker,
    ctf,
    exchange,
    predictAccount
  );
  if (args.marketFlags.isNegRisk) {
    await ensurePredictFunNegRiskAdapterApproval({
      signer: args.signer,
      chainId: args.chainId,
      owner: maker,
      isYieldBearing: args.marketFlags.isYieldBearing,
      predictAccount,
    });
  }
}
