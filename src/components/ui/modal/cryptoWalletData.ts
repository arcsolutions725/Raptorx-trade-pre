"use client";

/**
 * Data for the Crypto wallet tab of the Deposit and withdraw popup (design/js/shell.js `deposit:` view,
 * tab "crypto"): which wallet is the user's RaptorX Base wallet, and its balances read on chain.
 *
 * The RaptorX Base wallet is the Privy embedded EVM wallet (walletClientType "privy"), the same wallet
 * Profile → Base wallet and the Portfolio show. A wallet imported through Privy is an extra embedded
 * wallet. Users who signed in with an external wallet and have no embedded one fall back to that wallet.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePrivy } from "@privy-io/react-auth";
import { createPublicClient, erc20Abi, formatUnits, http } from "viem";
import { base } from "viem/chains";
import { BASE_RPC_URL } from "@/constants/api";
import { USDC_BASE_ADDRESS } from "@/constants/tokens";
import { usePhantomConnect } from "@/components/providers/PhantomConnectProvider";

/** Browser client for Base mainnet (same RPC the Limitless balance and the portfolio API use). */
export const baseClient = createPublicClient({
  chain: base,
  transport: http(BASE_RPC_URL),
});

export const BASE_CHAIN_ID = base.id; // 8453

export const ZERO = BigInt(0);

export type CwAssetKey = "ETH" | "USDC" | "WETH";

export type CwAsset = {
  key: CwAssetKey;
  decimals: number;
  icon: string;
  /** ERC-20 contract on Base; none for native ETH */
  token?: `0x${string}`;
};

export const CW_ASSETS: readonly CwAsset[] = [
  { key: "ETH", decimals: 18, icon: "/images/tokens/eth.webp" },
  { key: "USDC", decimals: 6, icon: "/images/tokens/usdc.webp", token: USDC_BASE_ADDRESS },
  {
    key: "WETH",
    decimals: 18,
    icon: "/images/tokens/weth.webp",
    token: "0x4200000000000000000000000000000000000006",
  },
];

/** Chainlink ETH / USD price feed on Base mainnet (8 decimals). */
const ETH_USD_FEED = "0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70" as const;
const FEED_ABI = [
  {
    type: "function",
    name: "latestRoundData",
    stateMutability: "view",
    inputs: [],
    outputs: [
      { name: "roundId", type: "uint80" },
      { name: "answer", type: "int256" },
      { name: "startedAt", type: "uint256" },
      { name: "updatedAt", type: "uint256" },
      { name: "answeredInRound", type: "uint80" },
    ],
  },
] as const;
/** A price older than this is not shown (the feed updates at least every 20 minutes). */
const PRICE_MAX_AGE_S = 3 * 60 * 60;

/* ---------------- wallets ---------------- */

export type CwWallet = {
  address: `0x${string}`;
  /** raptorx: the Privy embedded wallet · imported: imported into Privy · external: MetaMask etc. */
  kind: "raptorx" | "imported" | "external";
  /** Short name for the wallet picker and the deposit label */
  label: string;
};

type LinkedWallet = {
  type?: string;
  address?: string;
  chainType?: string;
  walletClientType?: string;
  imported?: boolean;
  walletIndex?: number | null;
};

const EXTERNAL_NAMES: Record<string, string> = {
  metamask: "MetaMask",
  rabby_wallet: "Rabby",
  coinbase_wallet: "Coinbase Wallet",
  coinbase_smart_wallet: "Coinbase Wallet",
  phantom: "Phantom",
  wallet_connect: "WalletConnect",
  wallet_connect_v2: "WalletConnect",
  okx_wallet: "OKX Wallet",
  rainbow: "Rainbow",
};

const isEvmAddress = (a: string | null | undefined): a is `0x${string}` =>
  !!a && /^0x[0-9a-fA-F]{40}$/.test(a);

/**
 * The user's EVM wallets for the Crypto wallet tab: the RaptorX (Privy embedded) wallet first, then a
 * wallet imported through Privy, then other embedded HD wallets. Without an embedded wallet: the
 * external wallet the user signed in with (the one saved as Profile → Base wallet).
 */
export function useCryptoWallets() {
  const { ready, authenticated: privyAuth, user } = usePrivy();
  const { isAuthenticated: phantomAuth, user: phantomUser } = usePhantomConnect();

  const wallets = useMemo<CwWallet[]>(() => {
    const linked = privyAuth
      ? (((user as { linkedAccounts?: LinkedWallet[] } | null)?.linkedAccounts ?? []).filter(
          (w) => w.type === "wallet" && w.chainType === "ethereum" && isEvmAddress(w.address),
        ) as (LinkedWallet & { address: `0x${string}` })[])
      : [];
    const embedded = linked
      .filter((w) => w.walletClientType === "privy" || w.walletClientType === "privy-v2")
      .sort(
        (a, b) =>
          Number(!!a.imported) - Number(!!b.imported) ||
          (a.walletIndex ?? 0) - (b.walletIndex ?? 0),
      );
    if (embedded.length) {
      let extra = 0;
      return embedded.map((w, i): CwWallet => {
        if (w.imported) return { address: w.address, kind: "imported", label: "Imported wallet" };
        if (i === 0) return { address: w.address, kind: "raptorx", label: "RaptorX wallet" };
        extra += 1;
        return { address: w.address, kind: "raptorx", label: `RaptorX wallet ${extra + 1}` };
      });
    }
    const external = linked[0];
    if (external) {
      return [
        {
          address: external.address,
          kind: "external",
          label: EXTERNAL_NAMES[external.walletClientType ?? ""] ?? "Connected wallet",
        },
      ];
    }
    if (phantomAuth && isEvmAddress(phantomUser?.ethereumWallet)) {
      return [{ address: phantomUser.ethereumWallet, kind: "external", label: "Phantom" }];
    }
    return [];
  }, [privyAuth, user, phantomAuth, phantomUser]);

  return {
    /** Privy finished loading (or the user is signed in with Phantom) */
    ready: ready || phantomAuth,
    /** Signed in through Privy: needed to send from, import into or export an embedded wallet */
    privyAuth,
    wallets,
  };
}

/* ---------------- balances ---------------- */

export type CwBalances = Record<CwAssetKey, bigint> & {
  /** ETH price in USD from the Chainlink feed; null when unavailable or stale */
  ethUsd: number | null;
  /** current max fee per gas on Base (wei); null when the estimate failed */
  maxFeePerGas: bigint | null;
};

/** ETH, USDC and WETH balances of a Base address, the ETH / USD price and the gas price, read on chain. */
export function useBaseWalletBalances(address: `0x${string}` | undefined) {
  return useQuery({
    queryKey: ["cw-base-balances", address?.toLowerCase()],
    enabled: !!address,
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<CwBalances> => {
      const owner = address as `0x${string}`;
      const tokenBalance = (token: `0x${string}`) =>
        baseClient.readContract({
          address: token,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [owner],
        });
      const [eth, usdc, weth, price, fees] = await Promise.all([
        baseClient.getBalance({ address: owner }),
        tokenBalance(CW_ASSETS[1].token!),
        tokenBalance(CW_ASSETS[2].token!),
        baseClient
          .readContract({ address: ETH_USD_FEED, abi: FEED_ABI, functionName: "latestRoundData" })
          .catch(() => null),
        baseClient.estimateFeesPerGas().catch(() => null),
      ]);
      let ethUsd: number | null = null;
      if (price) {
        const [, answer, , updatedAt] = price;
        const age = Date.now() / 1000 - Number(updatedAt);
        if (answer > ZERO && age < PRICE_MAX_AGE_S) ethUsd = Number(answer) / 1e8;
      }
      return { ETH: eth, USDC: usdc, WETH: weth, ethUsd, maxFeePerGas: fees?.maxFeePerGas ?? null };
    },
  });
}

/* ---------------- amounts ---------------- */

/** Gas a plain ETH transfer and an ERC-20 transfer use (with headroom). */
export const GAS_ETH_TRANSFER = BigInt(21_000);
export const GAS_TOKEN_TRANSFER = BigInt(65_000);
/** Least ETH that Max leaves for the network fee (Base L2 + L1 data fee), 0.00002 ETH. */
const MIN_ETH_RESERVE = BigInt("20000000000000");

/** ETH that "Max" leaves in the wallet for the withdrawal's own network fee. */
export function ethGasReserve(maxFeePerGas: bigint | null): bigint {
  const est = maxFeePerGas ? GAS_ETH_TRANSFER * maxFeePerGas * BigInt(3) : ZERO;
  return est > MIN_ETH_RESERVE ? est : MIN_ETH_RESERVE;
}

/** "1,234.5678", "0.00", "<0.000001" — trims trailing zeros, keeps at least two decimals. */
export function fmtToken(raw: bigint, decimals: number, maxFrac = 6): string {
  if (raw === ZERO) return "0.00";
  const [int, frac = ""] = formatUnits(raw, decimals).split(".");
  let f = frac.slice(0, maxFrac).replace(/0+$/, "");
  if (BigInt(int) === ZERO && !f) return `<0.${"0".repeat(maxFrac - 1)}1`;
  if (f.length < 2) f = f.padEnd(2, "0");
  return `${BigInt(int).toLocaleString("en-US")}.${f}`;
}

/** Amount for an input box: plain digits, no grouping, no rounding up. */
export function toInputAmount(raw: bigint, decimals: number): string {
  const s = formatUnits(raw, decimals);
  return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
}

export function fmtUsd(n: number): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export const shortAddr = (a: string) => (a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
