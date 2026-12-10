/**
 * Calls made through a Predict account (a Kernel v3 smart account owned by the user's wallet).
 *
 * Kernel's single-call execute takes `abi.encodePacked(target, value, callData)`: a 20-byte target, a 32-byte value,
 * then the call (ERC-7579; the SDK's `encodeExecutionCalldata` is `concat([to, toBeHex(value, 32), calldata])`).
 * Our copy padded the target to 32 bytes, so the account decoded a wrong target and a huge value and the approval /
 * redeem never happened.
 */
import { BigNumber, utils } from "ethers";
import { isPredictFunPredictAccount } from "@/lib/predictfun/predictAccountSigning";

/** Kernel execute mode for one call (all zero bytes), as in the SDK. */
export const PREDICT_FUN_KERNEL_EXEC_MODE = `0x${"0".repeat(64)}`;

export const PREDICT_FUN_KERNEL_EXECUTE_ABI = [
  "function execute(bytes32 execMode, bytes executionCalldata) payable",
];

export function encodePredictFunKernelExecution(target: string, innerCalldata: string, value: number | string = 0): string {
  return utils.hexConcat([
    utils.getAddress(target),
    utils.hexZeroPad(BigNumber.from(value).toHexString(), 32),
    innerCalldata,
  ]);
}

/**
 * The Predict account to send through, or null to send from the wallet itself. Storage also holds the plain wallet
 * address as the "account" of an ordinary wallet (GET /account returns it); sending a Kernel call to a plain wallet
 * is a no-op transfer to itself that still reports success, which is how redeem "succeeded" without paying out.
 */
export function predictFunSmartAccountOrNull(
  walletAddress: string | null | undefined,
  predictAccount: string | null | undefined
): string | null {
  if (!walletAddress || !predictAccount) return null;
  return isPredictFunPredictAccount(walletAddress, predictAccount) ? utils.getAddress(predictAccount) : null;
}
