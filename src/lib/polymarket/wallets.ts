import { concat, encodeAbiParameters, getContractAddress, keccak256, numberToHex, type Address, type Hex } from "viem";

/**
 * Polymarket account wallet addresses for a signer (the user's Privy EOA), derived the way @polymarket/client
 * 0.20.1 derives them (src/wallet.ts, environments.ts `production.walletDerivation`; saved under
 * scratchpad/polydocs/sources). The SDK keeps these internal, and we need the address before any session
 * exists (balance, positions, deposit addresses, My orders).
 *
 * - Deposit Wallet: Polymarket's default trading wallet since 2026-05. The current factory deploys BEACON
 *   proxies; wallets made before 2026-06-29 are UUPS proxies at a different address (the SDK uses the UUPS one
 *   when it is deployed).
 * - Safe: the legacy wallet RaptorX's old integration deployed (signature type 2). Still gasless and tradable
 *   through the SDK, so users who already have one keep it (their cash and positions are there).
 */
export const DEPOSIT_WALLET_FACTORY = "0x00000000000Fb5C9ADea0298D729A0CB3823Cc07" as const;
export const DEPOSIT_WALLET_BEACON = "0x7A18EDfe055488A3128f01F563e5B479D92ffc3a" as const;
export const DEPOSIT_WALLET_UUPS_IMPLEMENTATION = "0x58CA52ebe0DadfdF531Cde7062e76746de4Db1eB" as const;
export const SAFE_FACTORY = "0xaacFeEa03eb1561C4e67d661e40682Bd20E3541b" as const;
const SAFE_INIT_CODE_HASH = "0x2bce2127ff07fb632d16c8347c4ebf501f4841168bed00d9e6ef715ddb6fcecf" as const;

// ERC-1967 proxy init code pieces (SDK wallet.ts)
const UUPS_PREFIX = BigInt("0x61003d3d8160233d3973");
const UUPS_CONST1 = "0xcc3735a920a3ca505d382bbc545af43d6000803e6038573d6000fd5b3d6000f3" as const;
const UUPS_CONST2 = "0x5155f3363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076" as const;
const BEACON_PREFIX = BigInt("0x6100523d8160233d3973");
const BEACON_CONST1 = "0xb3582b35133d50545afa5036515af43d6000803e604d573d6000fd5b3d6000f3" as const;
const BEACON_CONST2 = "0x1b60e01b36527fa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6c" as const;
const BEACON_CONST3 = "0x60195155f3363d3d373d3d363d602036600436635c60da" as const;

/** abi.encode(factory, bytes32(signer)): the proxy's constructor args, and keccak of it is the CREATE2 salt. */
function depositWalletArgs(signer: Address): Hex {
  const walletId = `0x${signer.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  return encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [DEPOSIT_WALLET_FACTORY, walletId]);
}

/** The 10-byte init code prefix carries the args length at bits 56+ (SDK: prefix + (len << 56n)). */
function prefixWithArgsLength(prefix: bigint, args: Hex): Hex {
  const argsByteLength = BigInt((args.length - 2) / 2);
  return numberToHex(prefix + (argsByteLength << BigInt(56)), { size: 10 });
}

/** The Deposit Wallet the current factory deploys for `signer` (what new users get). */
export function deriveDepositWalletAddress(signer: Address): Address {
  const args = depositWalletArgs(signer);
  const bytecodeHash = keccak256(
    concat([prefixWithArgsLength(BEACON_PREFIX, args), DEPOSIT_WALLET_BEACON, BEACON_CONST3, BEACON_CONST2, BEACON_CONST1, args]),
  );
  return getContractAddress({ opcode: "CREATE2", from: DEPOSIT_WALLET_FACTORY, salt: keccak256(args), bytecodeHash });
}

/** A Deposit Wallet made before 2026-06-29 (UUPS proxy). Only used when it is already deployed. */
export function deriveLegacyDepositWalletAddress(signer: Address): Address {
  const args = depositWalletArgs(signer);
  const bytecodeHash = keccak256(
    concat([prefixWithArgsLength(UUPS_PREFIX, args), DEPOSIT_WALLET_UUPS_IMPLEMENTATION, "0x6009", UUPS_CONST2, UUPS_CONST1, args]),
  );
  return getContractAddress({ opcode: "CREATE2", from: DEPOSIT_WALLET_FACTORY, salt: keccak256(args), bytecodeHash });
}

/** The Polymarket Safe for `signer` (RaptorX's old integration, and polymarket.com's external-wallet accounts). */
export function deriveSafeWalletAddress(signer: Address): Address {
  // lowercase: viem rejects mixed case that isn't a valid checksum, and the encoding ignores case anyway
  const salt = keccak256(encodeAbiParameters([{ type: "address" }], [signer.toLowerCase() as Address]));
  return getContractAddress({ opcode: "CREATE2", from: SAFE_FACTORY, salt, bytecodeHash: SAFE_INIT_CODE_HASH });
}

export type PolymarketWalletKind = "deposit" | "safe";

export interface PolymarketAccountWallet {
  address: Address;
  kind: PolymarketWalletKind;
}

/**
 * Which wallet a signer trades from, given which candidate addresses already have contract code on Polygon:
 * a deployed Safe first (the user's existing funds and positions live there), then a deployed pre-June
 * Deposit Wallet, else the current Deposit Wallet (deployed by the SDK inside the first trade).
 */
export function pickAccountWallet(signer: Address, isDeployed: (address: Address) => boolean): PolymarketAccountWallet {
  const safe = deriveSafeWalletAddress(signer);
  if (isDeployed(safe)) return { address: safe, kind: "safe" };
  const legacy = deriveLegacyDepositWalletAddress(signer);
  if (isDeployed(legacy)) return { address: legacy, kind: "deposit" };
  return { address: deriveDepositWalletAddress(signer), kind: "deposit" };
}
