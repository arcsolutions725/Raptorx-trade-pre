/**
 * Any-coin deposits under the minimum: which ones to tell the user about, and what to say.
 * A coin sent under the minimum is kept, not converted. The Deposit window lists it ("Kept"), but the user
 * may never open it, so the app says so once, wherever they are (src/hooks/useAnyCoinDeposits.ts).
 * Shared by the browser and the tests (no secrets, no React).
 */
import { formatUnits } from "viem";
import type { AnyDepositHolding } from "@/lib/contracts/anyDeposit";

/** Under this it's a leftover (dust, or POL kept beside the gas reserve), not a deposit: no message. */
export const SMALL_NOTICE_FROM_USD = 1;

const keyOf = (h: { chainId: number; token: string | null }) => `${h.chainId}:${h.token ?? "native"}`;

/**
 * The kept coins to tell about now, and the record to store afterwards. `told` maps coin -> balance
 * already told about: the same coin with the same balance is told once; more of it arriving while still
 * under the minimum is told again, with the new total.
 */
export function smallDepositsToTell(
  holdings: readonly AnyDepositHolding[],
  told: Readonly<Record<string, string>>,
): { fresh: AnyDepositHolding[]; told: Record<string, string> } {
  const fresh = holdings.filter(
    (h) => h.status === "small" && (h.usd ?? 0) >= SMALL_NOTICE_FROM_USD && told[keyOf(h)] !== h.balance,
  );
  const next = { ...told };
  for (const h of fresh) next[keyOf(h)] = h.balance;
  return { fresh, told: next };
}

function coinText(raw: string, decimals: number): string {
  const n = Number(formatUnits(BigInt(raw), decimals));
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 1000 ? 2 : n >= 1 ? 4 : 6 });
}

/** The warning's title and text for `fresh` (not empty). */
export function smallDepositMessage(fresh: readonly AnyDepositHolding[], minUsd: number): { title: string; text: string } {
  const h = fresh[0];
  const what = `${coinText(h.amount, h.decimals)} ${h.symbol} on ${h.chainName} ($${(h.usd ?? 0).toFixed(2)})`;
  return {
    title: `Deposit under the $${minUsd} minimum`,
    text:
      fresh.length === 1
        ? `${what} wasn't converted. It's safe in your wallet: send more ${h.symbol} on ${h.chainName} and it converts once the total reaches $${minUsd}.`
        : `${what} and ${fresh.length - 1} more weren't converted. They're safe in your wallet, and the Deposit window lists them.`,
  };
}
