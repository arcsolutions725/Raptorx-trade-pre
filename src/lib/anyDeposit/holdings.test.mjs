// Run with: npm test
// Alchemy "Tokens By Wallet" answers, in the shape of the docs' examples.
import { test } from "node:test";
import assert from "node:assert/strict";

const { coinsFromAlchemy, looksLikeSpam, usdOf, convertibleAmount } = await import("./holdings.ts");
const { isKeptToken, isRelayContract, relayContracts, ORIGIN_CHAINS } = await import("./chains.ts");

const W = "0x1E6E8695FAb3Eb382534915eA8d7Cc1D1994B152";
const tok = (network, tokenAddress, tokenBalance, meta, price) => ({
  address: W,
  network,
  tokenAddress,
  tokenBalance,
  tokenMetadata: meta,
  tokenPrices: price === undefined ? [] : [{ currency: "usd", value: String(price), lastUpdatedAt: "2026-12-14T10:00:00Z" }],
});

test("reads coins on the origin networks, skipping Base, kept cash, spam and zero balances", () => {
  const { coins, nativeBalances, failedNetworks } = coinsFromAlchemy({
    data: {
      tokens: [
        tok("eth-mainnet", null, "0x02c68af0bb140000", { decimals: 18, symbol: "ETH", name: "Ethereum" }, 3000),
        tok("arb-mainnet", "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", "25000000", { decimals: 6, symbol: "USDT", name: "Tether USD", logo: "https://x.test/usdt.png" }, 1),
        tok("base-mainnet", "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "0x5f5e100", { decimals: 6, symbol: "USDC", name: "USD Coin" }, 1),
        tok("bnb-mainnet", null, "0x2386f26fc10000", { decimals: 18, symbol: "BNB", name: "BNB" }, 600),
        tok("bnb-mainnet", "0x55d398326f99059fF775485246999027B3197955", "0x8ac7230489e80000", { decimals: 18, symbol: "USDT", name: "Tether" }, 1),
        tok("matic-mainnet", "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174", "0x5f5e100", { decimals: 6, symbol: "USDC.e", name: "Bridged USDC" }, 1),
        tok("opt-mainnet", "0x1111111111111111111111111111111111111111", "0x10", { decimals: 18, symbol: "VISIT", name: "Claim at reward-site.com" }, 4),
        tok("opt-mainnet", "0x2222222222222222222222222222222222222222", "0x0", { decimals: 18, symbol: "OP", name: "Optimism" }, 1),
        tok("arb-mainnet", "0x912CE59144191C1204E64559FE8253a0e49E6548", "0x56bc75e2d63100000", { decimals: 18, symbol: "ARB", name: "Arbitrum" }),
        { ...tok("linea-mainnet", "0x3333333333333333333333333333333333333333", "0x10", {}, 1), error: "metadata failed" },
      ],
    },
    error: { message: "Failed to fetch tokens on certain networks", partialErrors: [{ network: "matic-mainnet", message: "Internal server error" }] },
  });
  assert.deepEqual(
    coins.map((c) => `${c.chainId}:${c.symbol}`),
    ["1:ETH", "42161:USDT", "42161:ARB"],
  );
  const eth = coins[0];
  assert.equal(eth.token, null);
  assert.equal(eth.decimals, 18);
  assert.equal(eth.balance, 200000000000000000n);
  assert.equal(eth.priceUsd, 3000);
  assert.equal(coins[1].token, "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", "lowercase");
  assert.equal(coins[1].balance, 25000000n, "decimal balances too");
  assert.equal(coins[1].logo, "https://x.test/usdt.png");
  assert.equal(coins[2].priceUsd, null, "unpriced");
  assert.equal(nativeBalances.get(56), 10000000000000000n, "BNB is read for gas even though it's never sold");
  assert.deepEqual(failedNetworks, ["matic-mainnet"]);
});

test("spam names", () => {
  assert.equal(looksLikeSpam("USDT", "Tether USD"), false);
  assert.equal(looksLikeSpam("ARB", "Arbitrum"), false);
  assert.equal(looksLikeSpam("Visit", "uniswap-rewards.com"), true);
  assert.equal(looksLikeSpam("$ 5000", "Airdrop"), true);
  assert.equal(looksLikeSpam("X", "t.me/freebies"), true);
});

test("dollar values and the gas reserve", () => {
  assert.equal(usdOf(25000000n, 6, 1), 25);
  assert.equal(usdOf(10n ** 30n, 18, 2), 2_000_000_000_000);
  assert.equal(usdOf(1n, 6, null), null);
  assert.equal(convertibleAmount(5n * 10n ** 18n, true, 10n ** 18n), 4n * 10n ** 18n);
  assert.equal(convertibleAmount(10n ** 17n, true, 10n ** 18n), 0n);
  assert.equal(convertibleAmount(7n, false, 10n ** 18n), 7n, "coins don't keep a reserve");
  assert.equal(convertibleAmount(7n, true, undefined), 7n, "sponsored networks keep nothing");
});

test("kept coins and pinned Relay contracts", () => {
  assert.equal(isKeptToken(8453, null), true, "nothing on Base");
  assert.equal(isKeptToken(56, null), true, "BNB for Myriad / Predict.fun gas");
  assert.equal(isKeptToken(56, "0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d"), true, "USD1");
  assert.equal(isKeptToken(137, "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB"), true, "pUSD");
  assert.equal(isKeptToken(137, null), false, "POL converts (above 1 POL for gas)");
  assert.equal(isKeptToken(42161, "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9"), false);
  assert.equal(isRelayContract(42161, "0x4CD00E387622C35BDDB9B4C962C136462338BC31"), true);
  assert.equal(isRelayContract(59144, "0x4cd00e387622c35bddb9b4c962c136462338bc31"), false, "Linea has its own");
  assert.equal(isRelayContract(8453, "0x4cd00e387622c35bddb9b4c962c136462338bc31"), false, "Base is not an origin");
  assert.equal(relayContracts(999999).length, 0);
  for (const c of ORIGIN_CHAINS) {
    assert.equal(c.viem.id, c.id, c.name);
    assert.ok(c.rpcs.length && c.rpcs.every((u) => u.startsWith("https://")), c.name);
    assert.ok(c.gasReserve > 0n, c.name);
    // no Privy sponsorship unless NEXT_PUBLIC_DEPOSIT_GAS_SPONSORSHIP=on (Privy's paid plan isn't used, 2026-12-15)
    assert.equal(c.sponsored, false, c.name);
  }
});

test("Avalanche and Robinhood Chain (added 2026-12-15)", () => {
  const avax = ORIGIN_CHAINS.find((c) => c.id === 43114);
  const rh = ORIGIN_CHAINS.find((c) => c.id === 4663);
  // Privy can't sponsor gas on Avalanche: own AVAX pays, 0.02 AVAX kept for it
  assert.equal(avax.sponsored, false);
  assert.equal(avax.gasReserve, 20000000000000000n);
  assert.equal(convertibleAmount(10n ** 18n, true, avax.gasReserve), 980000000000000000n, "1 AVAX -> 0.98 converts");
  // the wallet pays Robinhood Chain's gas itself: $10.55 of ETH (0.00764) converts all but 0.0002 ETH
  assert.equal(convertibleAmount(7640000000000000n, true, rh.gasReserve), 7440000000000000n);
  assert.equal(rh.viem.blockExplorers.default.url, "https://robin.etherscan.io");
  // Relay's chain list gives both networks the default contracts
  assert.equal(isRelayContract(43114, "0x4cd00e387622c35bddb9b4c962c136462338bc31"), true);
  assert.equal(isRelayContract(4663, "0xb92fe925dc43a0ecde6c8b1a2709c170ec4fff4f"), true);
  assert.equal(isKeptToken(43114, null), false, "AVAX converts (above the reserve)");
  assert.equal(isKeptToken(4663, null), false);

  const { coins } = coinsFromAlchemy({
    data: {
      tokens: [
        tok("avax-mainnet", "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", "15000000", { decimals: 6, symbol: "USDC", name: "USD Coin" }, 1),
        tok("robinhood-mainnet", null, "0x0b1a2bc2ec500000", { decimals: 18, symbol: "ETH", name: "Ether" }, 3000),
      ],
    },
  });
  assert.deepEqual(
    coins.map((c) => [c.chainId, c.symbol]),
    [
      [43114, "USDC"],
      [4663, "ETH"],
    ],
  );
});
