// Checks the popular-token list (src/lib/trading/holdings.ts) against the
// contracts on Base: prints each address with the symbol the contract reports.
//   node --no-warnings --import ./scripts/test-hooks.mjs scripts/check-known-tokens.mjs
import { createPublicClient, erc20Abi, http } from "viem";
import { base } from "viem/chains";
import { POPULAR_BASE_TOKENS } from "../src/lib/trading/holdings.ts";

const client = createPublicClient({
  chain: base,
  transport: http(process.env.BASE_RPC_URL || "https://mainnet.base.org"),
  batch: { multicall: true },
});
let bad = 0;
const rows = await Promise.all(
  POPULAR_BASE_TOKENS.map(async (address) => {
    try {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
        client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
      ]);
      return `${address}  ${symbol}  (${decimals})`;
    } catch {
      bad += 1;
      return `${address}  NOT A TOKEN`;
    }
  }),
);
console.log(rows.join("\n"));
process.exitCode = bad ? 1 : 0;
