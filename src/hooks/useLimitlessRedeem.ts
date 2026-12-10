"use client";

import { useState, useCallback } from "react";
import { createPublicClient, createWalletClient, custom, http, isAddress, getAddress } from "viem";
import { base } from "viem/chains";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import { BASE_RPC_URL } from "@/constants/api";
import { moveToChain, type Eip1193 } from "@/lib/wallet/evmChain";
import { LIMITLESS_CTF_ADDRESS, LIMITLESS_USDC_ADDRESS } from "@/lib/limitless/order";

/**
 * Claim winnings of a resolved Limitless market, on-chain from the user's own wallet (Limitless doesn't redeem
 * for EOA wallets: api-reference/portfolio/redeem).
 * - Simple markets: ConditionalTokens.redeemPositions(collateral, 0x0, conditionId, [1, 2]).
 * - NegRisk markets (negRiskRequestId set): NegRiskAdapter(venue.adapter).redeemPositions(conditionId,
 *   [yes balance, no balance]); the adapter pulls the shares, so it needs setApprovalForAll on the CTF first.
 * Collateral and adapter come from the market (GET /markets/:slug); the CTF address from Limitless's contract list.
 */

const CTF_ABI = [
  {
    type: "function",
    name: "redeemPositions",
    stateMutability: "nonpayable",
    inputs: [
      { name: "collateralToken", type: "address" },
      { name: "parentCollectionId", type: "bytes32" },
      { name: "conditionId", type: "bytes32" },
      { name: "indexSets", type: "uint256[]" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "payoutDenominator",
    stateMutability: "view",
    inputs: [{ name: "conditionId", type: "bytes32" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "id", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "isApprovedForAll",
    stateMutability: "view",
    inputs: [
      { name: "account", type: "address" },
      { name: "operator", type: "address" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "function",
    name: "setApprovalForAll",
    stateMutability: "nonpayable",
    inputs: [
      { name: "operator", type: "address" },
      { name: "approved", type: "bool" },
    ],
    outputs: [],
  },
] as const;

const NEG_RISK_ADAPTER_ABI = [
  {
    type: "function",
    name: "redeemPositions",
    stateMutability: "nonpayable",
    inputs: [
      { name: "_conditionId", type: "bytes32" },
      { name: "_amounts", type: "uint256[]" },
    ],
    outputs: [],
  },
] as const;

const PARENT_COLLECTION_ID = ("0x" + "0".repeat(64)) as `0x${string}`;
const INDEX_SETS = [BigInt(1), BigInt(2)];

const basePublic = createPublicClient({ chain: base, transport: http(BASE_RPC_URL) });

/** bytes32 condition id (0x + 64 hex). */
function toConditionIdBytes32(value: string): `0x${string}` {
  const hex = value.startsWith("0x") ? value.slice(2) : value;
  if (hex.length > 64) return `0x${hex.slice(-64)}` as `0x${string}`;
  return `0x${hex.padStart(64, "0")}` as `0x${string}`;
}

export type LimitlessRedeemResult = { hash: string };

const NOT_REPORTED =
  "The result isn't on-chain yet. You can claim a few minutes after the market resolves. Try again soon.";

export function useLimitlessRedeem() {
  const { wallets } = useWallets();
  const { user } = usePrivy();
  const [isRedeeming, setIsRedeeming] = useState(false);

  const redeem = useCallback(
    async (account: `0x${string}`, marketSlug: string): Promise<LimitlessRedeemResult> => {
      if (!marketSlug?.trim()) throw new Error("Market slug is required to claim winnings.");

      const detailsRes = await fetch(`/api/limitless/market-details?slug=${encodeURIComponent(marketSlug.trim())}`, {
        cache: "no-store",
      });
      if (!detailsRes.ok) {
        const err = (await detailsRes.json().catch(() => ({}))).error ?? detailsRes.statusText;
        throw new Error(`Failed to load market: ${err}`);
      }
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      const details = (await detailsRes.json()) as { conditionId?: string | null; rawEventData?: any };
      const raw = details.rawEventData ?? {};
      const rawConditionId = details.conditionId ?? raw.conditionId;
      if (rawConditionId == null || String(rawConditionId).trim() === "") {
        throw new Error("This market can't be claimed here yet. Try again later.");
      }
      const conditionId = toConditionIdBytes32(String(rawConditionId).trim());
      const negRisk = !!raw.negRiskRequestId;
      const adapter = typeof raw.venue?.adapter === "string" && isAddress(raw.venue.adapter) ? getAddress(raw.venue.adapter) : null;
      const collateral =
        typeof raw.collateralToken?.address === "string" && isAddress(raw.collateralToken.address)
          ? getAddress(raw.collateralToken.address)
          : LIMITLESS_USDC_ADDRESS;
      if (negRisk && !adapter) throw new Error("This market can't be claimed here yet. Try again later.");

      // payout reported on-chain?
      const denominator = await basePublic
        .readContract({ address: LIMITLESS_CTF_ADDRESS, abi: CTF_ABI, functionName: "payoutDenominator", args: [conditionId] })
        .catch(() => null);
      if (denominator === BigInt(0)) throw new Error(NOT_REPORTED);

      const wallet =
        wallets.find((w) => w.address?.toLowerCase() === account.toLowerCase()) ??
        wallets.find((w) => w.address === user?.wallet?.address);
      if (!wallet) throw new Error("Wallet not found. Please connect your wallet.");
      const provider = (await wallet.getEthereumProvider()) as Eip1193;
      const moved = await moveToChain(base.id, { wallet, provider, chainName: "Base" });
      if (!moved.ok) throw new Error(moved.error);
      const client = createWalletClient({
        account,
        chain: base,
        transport: custom((moved.provider ?? provider) as Parameters<typeof custom>[0]),
      });

      setIsRedeeming(true);
      try {
        if (!negRisk) {
          const hash = await client.writeContract({
            address: LIMITLESS_CTF_ADDRESS,
            abi: CTF_ABI,
            functionName: "redeemPositions",
            args: [collateral, PARENT_COLLECTION_ID, conditionId, INDEX_SETS],
          });
          return { hash };
        }

        // NegRisk: redeem the wallet's YES / NO balances through the adapter
        const yesId = raw.tokens?.yes ?? raw.yesPositionId;
        const noId = raw.tokens?.no ?? raw.noPositionId;
        if (yesId == null || noId == null) throw new Error("This market can't be claimed here yet. Try again later.");
        const [yes, no] = await Promise.all(
          [yesId, noId].map((id) =>
            basePublic.readContract({ address: LIMITLESS_CTF_ADDRESS, abi: CTF_ABI, functionName: "balanceOf", args: [account, BigInt(String(id))] }),
          ),
        );
        if (yes === BigInt(0) && no === BigInt(0)) throw new Error("No shares left to claim in this market.");
        const approved = await basePublic.readContract({
          address: LIMITLESS_CTF_ADDRESS,
          abi: CTF_ABI,
          functionName: "isApprovedForAll",
          args: [account, adapter as `0x${string}`],
        });
        if (!approved) {
          const approveHash = await client.writeContract({
            address: LIMITLESS_CTF_ADDRESS,
            abi: CTF_ABI,
            functionName: "setApprovalForAll",
            args: [adapter as `0x${string}`, true],
          });
          const receipt = await basePublic.waitForTransactionReceipt({ hash: approveHash, timeout: 120_000 });
          if (receipt.status !== "success") throw new Error("Approving your shares failed. Try again.");
        }
        const hash = await client.writeContract({
          address: adapter as `0x${string}`,
          abi: NEG_RISK_ADAPTER_ABI,
          functionName: "redeemPositions",
          args: [conditionId, [yes, no]],
        });
        return { hash };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/result for condition not received yet|result not received|payout.*not.*set/i.test(msg)) throw new Error(NOT_REPORTED);
        throw err;
      } finally {
        setIsRedeeming(false);
      }
    },
    [wallets, user?.wallet?.address],
  );

  return { redeem, isRedeeming };
}
