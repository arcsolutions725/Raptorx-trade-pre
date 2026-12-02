/** Balances of the user's active wallet: ETH, USDC, WETH, and tokens traded on RaptorX. */
import { getAddress } from "viem";
import {
  BASE_CHAIN_ID,
  PAY_TOKENS,
  findPayToken,
  type Address,
  type TokenBalance,
  type TokenInfo,
  type WalletBalances,
} from "@/lib/contracts/trading";
import { prisma } from "@/lib/prisma";
import { ApiError, describeError } from "@/lib/http/apiError";
import { roundPrice, roundUsd, tokenAmount } from "@/lib/pnl/present";
import { readBalances } from "./chain";
import { usdValue } from "./format";
import { getMarkets, getTokenInfo, payTokenPriceUsd } from "./market";

export async function walletBalances(userId: string, wallet: Address, extraToken?: Address): Promise<WalletBalances> {
  // Tokens this user traded here (latest symbol/decimals per token).
  const rows = await prisma.trade.findMany({
    where: { userId, status: "CONFIRMED" },
    distinct: ["tokenAddress"],
    orderBy: { createdAt: "desc" },
    select: { tokenAddress: true, tokenSymbol: true, tokenName: true, tokenDecimals: true },
    take: 100,
  });
  const traded = rows.map((t) => ({ ...t, asked: t.tokenAddress === extraToken }));
  // A token the user asked about but never traded: details come from its contract.
  if (extraToken && !findPayToken(extraToken) && !rows.some((t) => t.tokenAddress === extraToken)) {
    let info: TokenInfo | null;
    try {
      info = await getTokenInfo(extraToken);
    } catch (err) {
      console.error("[wallet] token lookup failed:", describeError(err));
      throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
    }
    if (!info) throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", { token: "Not a token on Base" });
    traded.unshift({
      tokenAddress: extraToken,
      tokenSymbol: info.symbol,
      tokenName: info.name,
      tokenDecimals: info.decimals,
      asked: true,
    });
  }

  const usdc = PAY_TOKENS.USDC;
  const weth = PAY_TOKENS.WETH;
  const addresses = [usdc.address, weth.address, ...traded.map((t) => t.tokenAddress as Address)];
  let bal;
  try {
    bal = await readBalances(wallet, addresses);
  } catch (err) {
    console.error("[wallet] balance read failed:", describeError(err));
    throw new ApiError(503, "UPSTREAM_UNAVAILABLE", "Base network is temporarily unavailable. Please try again.");
  }

  const [markets, ethPrice, wethPrice] = await Promise.all([
    getMarkets(traded.map((t) => t.tokenAddress)),
    payTokenPriceUsd(PAY_TOKENS.ETH.address),
    payTokenPriceUsd(weth.address),
  ]);

  const entry = (token: TokenInfo, raw: bigint, price: number | null): TokenBalance => {
    const value = usdValue(raw, token.decimals, price);
    return {
      token,
      amount: tokenAmount(raw, token.decimals),
      priceUsd: price == null ? null : roundPrice(price),
      valueUsd: value == null ? null : roundUsd(value),
    };
  };

  const native = entry(PAY_TOKENS.ETH, bal.native, ethPrice);
  const usdcBal = entry(usdc, bal.tokens.get(usdc.address.toLowerCase()) ?? BigInt(0), 1);
  const wethBal = entry(weth, bal.tokens.get(weth.address.toLowerCase()) ?? BigInt(0), wethPrice ?? ethPrice);
  const others = traded
    .map((t) => {
      const raw = bal.tokens.get(t.tokenAddress) ?? BigInt(0);
      const m = markets.get(t.tokenAddress);
      const token: TokenInfo = {
        address: getAddress(t.tokenAddress),
        symbol: t.tokenSymbol,
        name: t.tokenName,
        decimals: t.tokenDecimals,
        logoUrl: m?.logoUrl ?? null,
      };
      return { raw, asked: t.asked, b: entry(token, raw, m?.priceUsd ?? null) };
    })
    .filter((x) => x.asked || x.raw > BigInt(0))
    .sort((a, b) => Number(b.asked) - Number(a.asked) || (b.b.valueUsd ?? -1) - (a.b.valueUsd ?? -1))
    .map((x) => x.b);

  const all = [native, usdcBal, wethBal, ...others];
  const total = all.reduce<number | null>(
    (sum, b) => (b.valueUsd == null || b.amount.raw === "0" ? sum : (sum ?? 0) + b.valueUsd),
    0,
  );

  return {
    chainId: BASE_CHAIN_ID,
    address: getAddress(wallet),
    native,
    tokens: [usdcBal, wethBal, ...others],
    totalValueUsd: total == null ? null : roundUsd(total),
    updatedAt: new Date().toISOString(),
  };
}
