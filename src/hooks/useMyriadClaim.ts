"use client";

import { useCallback, useState } from "react";
import type { providers } from "ethers";
import type { Address, Hex } from "viem";
import { MYRIAD_PREDICTION_MARKET_BSC } from "@/lib/myriad/predictionMarket";
import { MYRIAD_CONDITIONAL_TOKENS_BSC, MYRIAD_NEG_RISK_ADAPTER_BSC } from "@/lib/myriad/myriadBscConditionalTokens";
import { isAllowedMyriadClaimTarget, planMyriadClaim, type MyriadClaimablePosition } from "@/lib/myriad/claimPlan";
import { preflightEthCallOnBsc, sendBscTransactionWithViemWallet } from "@/lib/myriad/bscWalletTx";
import { formatMyriadTradeError } from "@/lib/myriad/formatMyriadTradeError";
import { useMyriadBscWallet } from "@/hooks/useMyriadBscWallet";

export type MyriadClaimResult = { success: true; txHashes: string[] } | { success: false; error: string };

const CLAIM_TARGETS = [MYRIAD_PREDICTION_MARKET_BSC, MYRIAD_CONDITIONAL_TOKENS_BSC, MYRIAD_NEG_RISK_ADAPTER_BSC] as const;

/**
 * Claim a resolved Myriad position on BNB Chain: AMM winnings via POST /markets/claim (PredictionMarket),
 * order-book winnings via POST /positions/redeem(-voided) (ConditionalTokens). See lib/myriad/claimPlan.
 * The chain switch moves the provider the wallet signs with (lib/wallet/evmChain), so the claim goes to BNB Chain.
 */
export function useMyriadClaim(ethersSigner: providers.JsonRpcSigner | null) {
  const [claimingKey, setClaimingKey] = useState<string | null>(null);
  const { toBsc } = useMyriadBscWallet(ethersSigner);

  const claim = useCallback(
    async (position: MyriadClaimablePosition & { key?: string }): Promise<MyriadClaimResult> => {
      if (!ethersSigner) return { success: false, error: "Log in and connect your wallet to claim." };
      const steps = planMyriadClaim(position);
      if (steps.length === 0) return { success: false, error: "Nothing to claim for this market yet." };
      setClaimingKey(position.key ?? `${position.tradingModel}:${position.marketId}`);
      try {
        const ready = await toBsc();
        if (!ready.ok) return { success: false, error: ready.error };
        const from = ready.address as Address;
        const txHashes: string[] = [];
        for (const step of steps) {
          const res = await fetch(step.route, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(step.body),
          });
          const j = (await res.json().catch(() => ({}))) as {
            error?: string;
            calldata?: unknown;
            to?: unknown;
            value?: unknown;
          };
          if (!res.ok || typeof j.calldata !== "string" || !j.calldata.startsWith("0x")) {
            const why = j.error ?? `HTTP ${res.status}`;
            return {
              success: false,
              error: /not resolved|not been resolved/i.test(why)
                ? "This market isn't resolved yet. Claim after it resolves."
                : `Myriad couldn't prepare the claim: ${why}`,
            };
          }
          const to = typeof j.to === "string" && j.to.startsWith("0x") ? j.to : MYRIAD_PREDICTION_MARKET_BSC;
          if (!isAllowedMyriadClaimTarget(to, CLAIM_TARGETS)) {
            return { success: false, error: "Myriad returned an unexpected contract for this claim. Nothing was sent." };
          }
          const value =
            typeof j.value === "string" && /^\d+$/.test(j.value)
              ? BigInt(j.value)
              : typeof j.value === "number" && Number.isSafeInteger(j.value) && j.value > 0
                ? BigInt(j.value)
                : BigInt(0);

          const pre = await preflightEthCallOnBsc({ from, to: to as Address, data: j.calldata as Hex });
          if (!pre.ok) {
            return { success: false, error: `This claim would fail: ${formatMyriadTradeError(pre.message)}` };
          }
          if (ready.provider) {
            const sent = await sendBscTransactionWithViemWallet(
              ready.provider as Parameters<typeof sendBscTransactionWithViemWallet>[0],
              from,
              { to: to as Address, data: j.calldata as Hex, value },
            );
            txHashes.push(sent.txHash);
          } else {
            const tx = await ethersSigner.sendTransaction({ to, data: j.calldata, value });
            const receipt = await tx.wait(1);
            txHashes.push(receipt?.transactionHash ?? tx.hash);
          }
        }
        return { success: true, txHashes };
      } catch (e) {
        return { success: false, error: formatMyriadTradeError(e) };
      } finally {
        setClaimingKey(null);
      }
    },
    [ethersSigner, toBsc],
  );

  return { claim, claimingKey };
}
