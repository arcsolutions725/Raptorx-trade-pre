import { hrefForExchange } from "@/lib/appRoutes";
import { NATIVE_ETH_ADDRESS, USDC_BASE_ADDRESS, WETH_BASE_ADDRESS } from "@/lib/contracts/trading";
import type { StackItem } from "@/lib/stacks/catalog";

type TokenItem = Extract<StackItem, { kind: "t" }>;

function itemKey(item: StackItem) {
  if (item.kind === "m") return `m:${item.question.trim().toLowerCase()}`;
  return `t:${item.symbol.trim().toUpperCase()}`;
}

/** Keep the first copy of each market or ticker, and fill in a later token address. */
export function uniqueStackItems(items: StackItem[]): StackItem[] {
  const out: StackItem[] = [];
  const seen = new Map<string, number>();
  for (const item of items) {
    if (!item || (item.kind !== "m" && item.kind !== "t")) continue;
    const key = itemKey(item);
    const at = seen.get(key);
    if (at == null) {
      seen.set(key, out.length);
      out.push(item);
      continue;
    }
    const prev = out[at];
    if (item.kind === "t" && prev.kind === "t" && !prev.address && item.address) {
      out[at] = { ...prev, address: item.address };
    }
  }
  return out;
}

function ticker(item: TokenItem) {
  return item.symbol.replace(/^\$/, "").trim().toUpperCase();
}

/** Contract used for candles and DexScreener. ETH quotes come from WETH. */
export function chartAddress(item: TokenItem): string | null {
  const sym = ticker(item);
  if (sym === "ETH" || sym === "WETH") return WETH_BASE_ADDRESS;
  if (sym === "USDC") return USDC_BASE_ADDRESS;
  const addr = item.address?.trim();
  return addr || null;
}

/** Exchange `?to=` for a stack token. ETH buys native ETH, never WETH. */
export function tradeHref(item: TokenItem): string {
  const sym = ticker(item);
  if (sym === "ETH" || sym === "WETH") return hrefForExchange({ to: NATIVE_ETH_ADDRESS });
  if (sym === "USDC") return "/exchange";
  return item.address ? hrefForExchange({ to: item.address }) : "/exchange";
}
