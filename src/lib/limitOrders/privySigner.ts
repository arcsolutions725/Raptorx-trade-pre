/**
 * Sends a Base transaction from the user's embedded wallet after they add
 * RaptorX as a signer. The server never holds the user's key.
 */
import { PrivyClient } from "@privy-io/server-auth";
import { getAddress, toHex, type Hex } from "viem";
import { prisma } from "@/lib/prisma";
import { getPrivyClient } from "@/lib/auth/privy";
import type { Address } from "@/lib/contracts/trading";

let signerClient: PrivyClient | null = null;

export function limitSignerConfigured(): boolean {
  return Boolean(
    process.env.PRIVY_AUTHORIZATION_PRIVATE_KEY?.trim() &&
      process.env.NEXT_PUBLIC_PRIVY_LIMIT_SIGNER_ID?.trim() &&
      process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim() &&
      process.env.PRIVY_APP_SECRET?.trim(),
  );
}

function client(): PrivyClient {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim();
  const secret = process.env.PRIVY_APP_SECRET?.trim();
  const key = process.env.PRIVY_AUTHORIZATION_PRIVATE_KEY?.trim();
  if (!appId || !secret || !key) throw new Error("Limit-order signer is not configured.");
  signerClient ??= new PrivyClient(appId, secret, { walletApi: { authorizationPrivateKey: key } });
  return signerClient;
}

export async function walletCanFillOffline(userId: string, walletAddress: string): Promise<{ ok: true; walletId: string } | { ok: false; reason: string }> {
  if (!limitSignerConfigured()) return { ok: false, reason: "Limit fills need the Privy signer to be configured." };
  const row = await prisma.wallet.findFirst({ where: { userId, address: walletAddress.toLowerCase() } });
  if (!row?.privyWalletId) return { ok: false, reason: "Limit orders need the RaptorX embedded wallet." };
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { privyId: true } });
  if (!user?.privyId) return { ok: false, reason: "Sign in again to refresh the wallet." };
  try {
    const privyUser = await getPrivyClient().getUserById(user.privyId);
    const linked = privyUser.linkedAccounts.find(
      (account) =>
        account.type === "wallet" &&
        "address" in account &&
        String(account.address).toLowerCase() === walletAddress.toLowerCase(),
    ) as { delegated?: boolean } | undefined;
    if (!linked?.delegated) return { ok: false, reason: "Allow RaptorX to fill this wallet's limit orders." };
    return { ok: true, walletId: row.privyWalletId };
  } catch {
    return { ok: false, reason: "Wallet permission could not be checked." };
  }
}

export async function sendWalletTransaction(walletId: string, tx: { to: Address; data: Hex; value: bigint; gas?: bigint | null }): Promise<Hex> {
  const sent = await client().walletApi.ethereum.sendTransaction({
    walletId,
    caip2: "eip155:8453",
    transaction: {
      to: getAddress(tx.to),
      data: tx.data,
      value: toHex(tx.value),
      chainId: 8453,
      ...(tx.gas ? { gasLimit: toHex(tx.gas) } : {}),
    },
  });
  return sent.hash as Hex;
}
