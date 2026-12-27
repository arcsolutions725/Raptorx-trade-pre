import { BASE_CHAIN_ID, type Address, type Hex } from "@/lib/contracts/trading";

export const LIMIT_ORDER_DOMAIN = {
  name: "RaptorX Limit Orders",
  version: "2",
  chainId: BASE_CHAIN_ID,
} as const;

export const LIMIT_ORDER_EXECUTOR = "raptorx-limit-executor";

export const LIMIT_ORDER_TYPES = {
  LimitOrder: [
    { name: "wallet", type: "address" },
    { name: "chainId", type: "uint256" },
    { name: "token", type: "address" },
    { name: "quote", type: "address" },
    { name: "side", type: "string" },
    { name: "mode", type: "string" },
    { name: "inputRaw", type: "uint256" },
    { name: "target", type: "string" },
    { name: "priceGuard", type: "string" },
    { name: "minOutRaw", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "feeCeilingBps", type: "uint256" },
    { name: "executor", type: "string" },
    { name: "expiry", type: "uint256" },
    { name: "nonce", type: "uint256" },
  ],
} as const;

export interface LimitOrderMessage {
  wallet: Address;
  chainId: number;
  token: Address;
  quote: Address;
  side: string;
  mode: string;
  inputRaw: string;
  target: string;
  priceGuard: string;
  minOutRaw: string;
  recipient: Address;
  feeCeilingBps: string;
  executor: string;
  expiry: string;
  nonce: string;
}

export function limitOrderTypedData(message: LimitOrderMessage) {
  return {
    domain: LIMIT_ORDER_DOMAIN,
    types: LIMIT_ORDER_TYPES,
    primaryType: "LimitOrder" as const,
    message: {
      ...message,
      chainId: BigInt(message.chainId),
      inputRaw: BigInt(message.inputRaw),
      minOutRaw: BigInt(message.minOutRaw),
      feeCeilingBps: BigInt(message.feeCeilingBps),
      expiry: BigInt(message.expiry),
      nonce: BigInt(message.nonce),
    },
  };
}

/** JSON-safe typed data for Privy. uint256 fields stay decimal strings so the payload can be serialized. */
export function limitOrderTypedDataForSigning(message: LimitOrderMessage) {
  return {
    domain: LIMIT_ORDER_DOMAIN,
    types: LIMIT_ORDER_TYPES,
    primaryType: "LimitOrder" as const,
    message: {
      ...message,
      chainId: String(message.chainId),
    },
  };
}

export function isSignature(value: string): value is Hex {
  return /^0x[a-fA-F0-9]{130}$/.test(value);
}
