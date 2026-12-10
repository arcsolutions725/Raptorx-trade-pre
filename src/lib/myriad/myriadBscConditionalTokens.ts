/**
 * Conditional Tokens (ERC1155 outcome positions) on BSC for Myriad.
 * Order-book markets only: AMM shares live inside the PredictionMarket contract and never touch this one.
 * @see https://docs.myriad.markets/builders/contract-addresses (OBConditionalTokens)
 */
const fromEnv =
  typeof process !== "undefined"
    ? process.env.NEXT_PUBLIC_MYRIAD_CONDITIONAL_TOKENS_BSC?.trim()
    : undefined;

export const MYRIAD_CONDITIONAL_TOKENS_BSC: `0x${string}` =
  fromEnv && fromEnv.startsWith("0x")
    ? (fromEnv as `0x${string}`)
    : "0x6413734f92248D4B29ae35883290BD93212654Dc";

/** OBNegRiskAdapter (BSC mainnet), a possible redeem target for multi-outcome events. Same docs page. */
export const MYRIAD_NEG_RISK_ADAPTER_BSC = "0xd96F26703Ddbf7d1Cb6858640eca34cF1893d53A" as const;
