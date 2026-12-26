/**
 * Rollout controls for limit orders. Market swaps stay available either way.
 */
export function limitOrdersEnabled(): boolean {
  return process.env.LIMIT_ORDERS_ENABLED !== "false";
}

export function limitOrdersShadow(): boolean {
  return process.env.LIMIT_ORDERS_SHADOW === "true";
}

export function walletInCanary(wallet: string): boolean {
  const raw = process.env.LIMIT_ORDERS_CANARY_WALLETS?.trim();
  if (!raw) return true;
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .includes(wallet.toLowerCase());
}

export function currentFeeBps(): number {
  const bps = Number(process.env.SWAP_FEE_BPS ?? "0");
  const recipient = process.env.SWAP_FEE_RECIPIENT?.trim() ?? "";
  if (!Number.isInteger(bps) || bps <= 0) return 0;
  if (!/^0x[a-fA-F0-9]{40}$/.test(recipient)) return 0;
  return Math.min(bps, 300);
}
