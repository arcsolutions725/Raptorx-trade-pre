/**
 * Any-coin deposits: the EVM networks whose coins RaptorX turns into ETH on
 * Base, and which coins are never touched. Shared by the server and the
 * browser (no secrets).
 *
 * A user's RaptorX Base address is the same address on every EVM network, so
 * anything sent to it on Arbitrum, Ethereum, ... lands in their own wallet
 * there. While they are signed in, the app sells it through Relay
 * (https://relay.link) for ETH delivered to that same address on Base.
 *
 * Never converted:
 *  - anything on Base: that is the trading wallet (RaptorX swaps, Limitless);
 *  - Myriad / Predict.fun cash on BNB Chain (USD1, USDT, USDC) and BNB for
 *    their gas;
 *  - Polymarket cash on Polygon (USDC.e, USDC, pUSD).
 */
import { defineChain } from "viem";
import {
  apeChain,
  arbitrum,
  avalanche,
  berachain,
  bsc,
  gnosis,
  ink,
  linea,
  mainnet,
  monad,
  optimism,
  polygon,
  soneium,
  unichain,
  worldchain,
  type Chain,
} from "viem/chains";

export type Address = `0x${string}`;

export interface OriginChain {
  id: number;
  name: string;
  /** Network name in Alchemy's Portfolio API. */
  alchemy: string;
  nativeSymbol: string;
  viem: Chain;
  /** Public RPCs for the browser (allowance reads), tried in order. */
  rpcs: readonly string[];
  /**
   * Gas paid by Privy (native gas sponsorship): only where `sponsorable` and
   * NEXT_PUBLIC_DEPOSIT_GAS_SPONSORSHIP=on. Otherwise the wallet pays its own
   * gas and keeps `gasReserve` of the network's own coin for it.
   */
  sponsored: boolean;
  /** Own coin kept for gas when not sponsored (base units). A token waits ("Needs gas") under a quarter of it. */
  gasReserve: bigint;
}

const ETHER = BigInt(10) ** BigInt(18);
/** `n` whole coins in base units (18 decimals). */
const coin = (n: number) => (ETHER * BigInt(Math.round(n * 1e6))) / BigInt(1e6);

/**
 * Privy native gas sponsorship needs Privy's paid plan (TEE wallets, credits). The owner can't use it
 * (2026-12-15), so it is off and every network's wallet pays its own gas. Set
 * NEXT_PUBLIC_DEPOSIT_GAS_SPONSORSHIP=on (and switch sponsorship on in the Privy dashboard) to let Privy
 * pay on the networks marked sponsorable.
 */
const SPONSORSHIP = process.env.NEXT_PUBLIC_DEPOSIT_GAS_SPONSORSHIP === "on";
/**
 * Where Privy could pay the gas. Not where RaptorX's prediction markets sign orders with this same address
 * (Polygon: Polymarket; BNB Chain: Myriad, Predict.fun): sponsorship upgrades the wallet there (EIP-7702),
 * which could upset those signatures. Not on Avalanche: Privy doesn't sponsor it.
 */
const sponsorable = () => SPONSORSHIP;

/**
 * Robinhood Chain (not in viem yet). Chain id, RPC and explorer as Relay lists
 * them (GET https://api.relay.link/chains, 2026-12-15); the RPC answered 0x1237.
 */
const robinhoodChain = defineChain({
  id: 4663,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } },
  blockExplorers: { default: { name: "Robinhood Chain Explorer", url: "https://robin.etherscan.io" } },
});

/*
 * gasReserve: a few times what a token conversion (approve + deposit, ~300k gas) cost on 2026-12-15:
 * Ethereum 0.07 gwei (it spikes to tens), Linea 0.35, Arbitrum and Robinhood 0.02, OP-stack chains under 0.02,
 * Polygon 275 gwei (0.08 POL), BNB 0.05, Avalanche 7.5 (0.0023 AVAX), Monad 102 (0.03 MON), ApeChain 102
 * (0.03 APE), Berachain 2 (0.0006 BERA), Gnosis 0.05.
 */
export const ORIGIN_CHAINS: readonly OriginChain[] = [
  { id: 1, name: "Ethereum", alchemy: "eth-mainnet", nativeSymbol: "ETH", viem: mainnet, rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.merkle.io"], sponsored: sponsorable(), gasReserve: coin(0.001) },
  { id: 42161, name: "Arbitrum", alchemy: "arb-mainnet", nativeSymbol: "ETH", viem: arbitrum, rpcs: ["https://arbitrum-one.publicnode.com", "https://arb1.arbitrum.io/rpc"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 10, name: "Optimism", alchemy: "opt-mainnet", nativeSymbol: "ETH", viem: optimism, rpcs: ["https://optimism.publicnode.com", "https://mainnet.optimism.io"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 137, name: "Polygon", alchemy: "matic-mainnet", nativeSymbol: "POL", viem: polygon, rpcs: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"], sponsored: false, gasReserve: coin(1) },
  // BNB itself is never sold (Myriad and Predict.fun gas)
  { id: 56, name: "BNB Chain", alchemy: "bnb-mainnet", nativeSymbol: "BNB", viem: bsc, rpcs: ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed.binance.org"], sponsored: false, gasReserve: coin(0.002) },
  { id: 43114, name: "Avalanche", alchemy: "avax-mainnet", nativeSymbol: "AVAX", viem: avalanche, rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://api.avax.network/ext/bc/C/rpc"], sponsored: false, gasReserve: coin(0.02) },
  { id: 4663, name: "Robinhood Chain", alchemy: "robinhood-mainnet", nativeSymbol: "ETH", viem: robinhoodChain, rpcs: ["https://rpc.mainnet.chain.robinhood.com", "https://robinhood.drpc.org"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 59144, name: "Linea", alchemy: "linea-mainnet", nativeSymbol: "ETH", viem: linea, rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com"], sponsored: sponsorable(), gasReserve: coin(0.0008) },
  { id: 130, name: "Unichain", alchemy: "unichain-mainnet", nativeSymbol: "ETH", viem: unichain, rpcs: ["https://mainnet.unichain.org", "https://unichain-rpc.publicnode.com"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 480, name: "World Chain", alchemy: "worldchain-mainnet", nativeSymbol: "ETH", viem: worldchain, rpcs: ["https://worldchain-mainnet.g.alchemy.com/public", "https://worldchain-mainnet.gateway.tenderly.co"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 57073, name: "Ink", alchemy: "ink-mainnet", nativeSymbol: "ETH", viem: ink, rpcs: ["https://rpc-gel.inkonchain.com", "https://ink.drpc.org"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 1868, name: "Soneium", alchemy: "soneium-mainnet", nativeSymbol: "ETH", viem: soneium, rpcs: ["https://rpc.soneium.org"], sponsored: sponsorable(), gasReserve: coin(0.0002) },
  { id: 100, name: "Gnosis", alchemy: "gnosis-mainnet", nativeSymbol: "xDAI", viem: gnosis, rpcs: ["https://rpc.gnosischain.com", "https://gnosis-rpc.publicnode.com"], sponsored: sponsorable(), gasReserve: coin(0.01) },
  { id: 80094, name: "Berachain", alchemy: "berachain-mainnet", nativeSymbol: "BERA", viem: berachain, rpcs: ["https://rpc.berachain.com", "https://berachain-rpc.publicnode.com"], sponsored: sponsorable(), gasReserve: coin(0.02) },
  { id: 33139, name: "ApeChain", alchemy: "apechain-mainnet", nativeSymbol: "APE", viem: apeChain, rpcs: ["https://rpc.apechain.com/http", "https://apechain.calderachain.xyz/http"], sponsored: sponsorable(), gasReserve: coin(0.5) },
  { id: 143, name: "Monad", alchemy: "monad-mainnet", nativeSymbol: "MON", viem: monad, rpcs: ["https://rpc.monad.xyz", "https://rpc3.monad.xyz"], sponsored: sponsorable(), gasReserve: coin(0.5) },
  // Plasma was removed on 2026-12-15: Alchemy runs a Plasma node (plasma-mainnet), but its Portfolio API never
  // read it ("Couldn't check Plasma" stayed with Plasma switched on in the Alchemy app), so deposits there
  // couldn't be seen. Add it back once Alchemy's Tokens By Wallet covers it.
];

export const originChain = (id: number): OriginChain | undefined => ORIGIN_CHAINS.find((c) => c.id === id);

/** Network names for the Deposit popup, in list order. */
export const ORIGIN_CHAIN_NAMES = ORIGIN_CHAINS.map((c) => c.name);

/** ETH on Base: where every conversion ends up. */
export const DEST_CHAIN_ID = 8453;
export const NATIVE_TOKEN: Address = "0x0000000000000000000000000000000000000000";

/**
 * Relay's contracts on each network (GET https://api.relay.link/chains:
 * protocol.v2.depository, contracts.erc20Router / approvalProxy, v3 and v3.2).
 * A conversion may only send to, and approve, these addresses, so a wrong or
 * tampered quote can't send the coin anywhere else.
 */
const RELAY_DEFAULT: readonly Address[] = [
  "0x4cd00e387622c35bddb9b4c962c136462338bc31", // depository
  "0x0729e2a4716d9f7dd17858d5d504426d228697f7", // erc20Router (and v3.2)
  "0x5567954cd026cebfe486062cb75848e0f1c12e58", // approvalProxy (and v3.2)
  "0xb92fe925dc43a0ecde6c8b1a2709c170ec4fff4f", // v3 erc20Router
  "0xccc88a9d1b4ed6b0eaba998850414b24f1c315be", // v3 approvalProxy
];
const RELAY_LINEA: readonly Address[] = [
  "0x59916da825d2d2ec1bf878d71c88826f6633ecca",
  "0x6328ea02d28131e58b28e55c6258258a30d90e05",
  "0xe4dfbd5e6784db1058124e2c87554c0591f0fb7b",
  "0x9ef6d3c2f60d7b9008d74cab1fc0f899c957c819",
  "0x8754bc615047de01228a7527b712806a71a8dc9a",
];

export function relayContracts(chainId: number): readonly Address[] {
  if (!originChain(chainId)) return [];
  return chainId === 59144 ? RELAY_LINEA : RELAY_DEFAULT;
}

export function isRelayContract(chainId: number, address: string | null | undefined): boolean {
  const a = address?.toLowerCase();
  return !!a && relayContracts(chainId).includes(a as Address);
}

/** "native" for the network's own coin, else the lowercase contract address. */
export const tokenKey = (token: string | null): string => (token ? token.toLowerCase() : "native");

const KEEP: Record<number, readonly string[]> = {
  // Myriad / Predict.fun cash (USD1, USDT, USDC: src/hooks/useMyriadBscBalances.ts), and BNB for their gas
  56: [
    "native",
    "0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d",
    "0x55d398326f99059ff775485246999027b3197955",
    "0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d",
  ],
  // Polymarket: USDC.e, USDC, pUSD
  137: [
    "0x2791bca1f2de4661ed88a30c99a7a9449aa84174",
    "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359",
    "0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb",
  ],
};

/** True for coins RaptorX never sells: see the file comment. */
export function isKeptToken(chainId: number, token: string | null): boolean {
  if (chainId === DEST_CHAIN_ID) return true;
  return KEEP[chainId]?.includes(tokenKey(token)) ?? false;
}

/** Explorer link for a transaction on an origin network or Base. */
export function txUrl(chainId: number, hash: string): string | null {
  const root = chainId === DEST_CHAIN_ID ? "https://basescan.org" : originChain(chainId)?.viem.blockExplorers?.default.url;
  return root && /^0x[0-9a-fA-F]{64}$/.test(hash) ? `${root.replace(/\/+$/, "")}/tx/${hash}` : null;
}
