"use client";

import { useCallback, useState } from "react";
import type { providers } from "ethers";
import type { PredictFunChainId } from "@/lib/predictfun/orderEip712";
import type { PredictFunPositionRedeemParams } from "@/lib/predictfun/parsePredictFunRedeem";
import { redeemPredictFunPositions } from "@/lib/predictfun/predictFunRedeem";
import { readPredictFunPredictAccount } from "@/lib/predictfun/predictFunAccountStorage";
import { predictFunSmartAccountOrNull } from "@/lib/predictfun/predictFunKernel";
import { moveToChain } from "@/lib/wallet/evmChain";

type PrivyWalletLike = {
  chainId?: string;
  switchChain: (chainId: number) => Promise<void>;
};

/**
 * Redeem resolved Predict.fun positions on BNB Chain (ethers v5, SDK-compatible calldata).
 * The chain switch is `moveToChain` (Privy 3's `wallet.switchChain` alone left the signer's provider on Polygon,
 * so the redeem went to the wrong chain). The wait is bounded (lib/predictfun/predictFunTx).
 * @see https://dev.predict.fun/trading/manage-positions
 */
export function usePredictFunRedeem() {
  const [redeemingKey, setRedeemingKey] = useState<string | null>(null);

  const redeem = useCallback(
    async (args: {
      rowKey: string;
      signer: providers.JsonRpcSigner;
      walletAddress: string;
      chainId: PredictFunChainId;
      params: PredictFunPositionRedeemParams;
      wallet?: PrivyWalletLike | null;
    }): Promise<string | undefined> => {
      const { rowKey, signer, walletAddress, chainId, params, wallet } = args;
      setRedeemingKey(rowKey);
      try {
        const moved = await moveToChain(chainId, { wallet, signer, chainName: "BNB Smart Chain" });
        if (!moved.ok) throw new Error(moved.error);
        const predictAccount = predictFunSmartAccountOrNull(
          walletAddress,
          readPredictFunPredictAccount(chainId, walletAddress)
        );
        return await redeemPredictFunPositions(signer, chainId, params, predictAccount);
      } finally {
        setRedeemingKey(null);
      }
    },
    []
  );

  return {
    redeem,
    redeemingKey,
    isRedeeming: (key: string) => redeemingKey === key,
  };
}
