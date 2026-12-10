/**
 * On-chain Predict.fun position redemption using ethers v5.
 * Mirrors @predictdotfun/sdk OrderBuilder.redeemPositions (no SDK import — SDK requires ethers v6).
 * @see https://dev.predict.fun/trading/manage-positions
 */
import { BigNumber, Contract, utils, type providers } from "ethers";
import {
  PREDICT_FUN_ADDRESSES_BY_CHAIN_ID,
  predictFunConditionalTokensAddress,
  predictFunNegRiskAdapterAddress,
  type PredictFunChainId,
} from "@/lib/predictfun/orderEip712";
import type { PredictFunPositionRedeemParams } from "@/lib/predictfun/parsePredictFunRedeem";
import { ensurePredictFunNegRiskAdapterApproval } from "@/lib/predictfun/predictFunApprovals";
import {
  encodePredictFunKernelExecution,
  PREDICT_FUN_KERNEL_EXEC_MODE,
  PREDICT_FUN_KERNEL_EXECUTE_ABI,
  predictFunSmartAccountOrNull,
} from "@/lib/predictfun/predictFunKernel";
import { assertNoPendingPredictFunTx, waitForPredictFunTx } from "@/lib/predictfun/predictFunTx";

const ZERO_HASH = `0x${"0".repeat(64)}` as const;

const CTF_REDEEM_ABI = [
  "function redeemPositions(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] indexSets)",
];

const NEG_RISK_REDEEM_ABI = [
  "function redeemPositions(bytes32 conditionId, uint256[] amounts)",
];

/** NegRiskAdapter.redeemPositions(conditionId, [yesAmount, noAmount]): the other outcome's amount is 0. */
export function predictFunNegRiskRedeemAmounts(indexSet: 1 | 2, amountWei: bigint): [BigNumber, BigNumber] {
  const amount = BigNumber.from(amountWei.toString());
  return indexSet === 1 ? [amount, BigNumber.from(0)] : [BigNumber.from(0), amount];
}

/** Where a redeem goes and what it sends (pure: the call the SDK makes for these params). */
export function buildPredictFunRedeemCall(
  chainId: PredictFunChainId,
  params: PredictFunPositionRedeemParams
): { target: string; data: string } {
  const { isNegRisk, isYieldBearing, conditionId, indexSet, amountWei } = params;
  if (isNegRisk) {
    return {
      target: predictFunNegRiskAdapterAddress(chainId, isYieldBearing),
      data: new utils.Interface(NEG_RISK_REDEEM_ABI).encodeFunctionData("redeemPositions", [
        conditionId,
        predictFunNegRiskRedeemAmounts(indexSet, amountWei),
      ]),
    };
  }
  return {
    target: predictFunConditionalTokensAddress(chainId, { isNegRisk: false, isYieldBearing }),
    data: new utils.Interface(CTF_REDEEM_ABI).encodeFunctionData("redeemPositions", [
      PREDICT_FUN_ADDRESSES_BY_CHAIN_ID[chainId].USDT,
      ZERO_HASH,
      conditionId,
      [BigNumber.from(indexSet)],
    ]),
  };
}

export async function redeemPredictFunPositions(
  signer: providers.JsonRpcSigner,
  chainId: PredictFunChainId,
  params: PredictFunPositionRedeemParams,
  predictAccountRaw: string | null
): Promise<string> {
  const walletAddress = await signer.getAddress();
  // a stored "account" equal to the wallet is a plain wallet: send directly (a Kernel call to it was a silent no-op)
  const predictAccount = predictFunSmartAccountOrNull(walletAddress, predictAccountRaw);
  const pendingKey = `redeem:${predictAccount ?? walletAddress}:${params.conditionId}:${params.indexSet}`.toLowerCase();
  await assertNoPendingPredictFunTx(pendingKey, "redeem", (h) => signer.provider.getTransactionReceipt(h));

  if (params.isNegRisk) {
    // "Merge or redeem: outcome tokens for NegRiskAdapter" (dev.predict.fun/trading/approvals)
    await ensurePredictFunNegRiskAdapterApproval({
      signer,
      chainId,
      owner: predictAccount ?? walletAddress,
      isYieldBearing: params.isYieldBearing,
      predictAccount,
    });
  }

  const call = buildPredictFunRedeemCall(chainId, params);
  const tx = predictAccount
    ? await new Contract(predictAccount, PREDICT_FUN_KERNEL_EXECUTE_ABI, signer).execute(
        PREDICT_FUN_KERNEL_EXEC_MODE,
        encodePredictFunKernelExecution(call.target, call.data)
      )
    : await signer.sendTransaction({ to: call.target, data: call.data });
  return waitForPredictFunTx(tx, { what: "redeem", pendingKey });
}
