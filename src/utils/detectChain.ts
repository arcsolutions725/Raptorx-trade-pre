/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Which chain a token is on. RaptorX lists, reports on and trades Base only, so
 * the question is always "is it Base?". Labels of other chains still appear in
 * old saved reports; they are read here only to show those reports correctly.
 */

const isBaseLabel = (raw: unknown): boolean => {
  const c = String(raw ?? "").trim().toLowerCase();
  return c === "base" || c === "8453";
};

/**
 * DexScreener responses come in two shapes: a bare pair (has `chainId`) and a token
 * profile (`{ pairs: [...] }`, no top-level `chainId`). All chains found, lowercase.
 */
function chainIdsFromDexData(dexData: any): string[] {
  const out: string[] = [];
  const add = (c: unknown) => {
    if (c != null && String(c).trim() !== "") out.push(String(c).trim().toLowerCase());
  };
  add(dexData?.chainId);
  for (const p of Array.isArray(dexData?.pairs) ? dexData.pairs : []) add(p?.chainId);
  return out;
}

/**
 * True when the token is on Base. The address must be an 0x contract; a chain
 * given by the caller decides, else DexScreener's answer, else unknown (false).
 */
export function isTokenOnBase(params: {
  address?: string | null;
  explicitChain?: string | null;
  dexData?: any;
}): boolean {
  if (!/^0x[a-fA-F0-9]{40}$/.test((params.address ?? "").trim())) return false;
  const explicit = (params.explicitChain ?? "").trim();
  if (explicit && !isBaseLabel(explicit)) return false;
  const found = chainIdsFromDexData(params.dexData);
  if (found.length) return found.some(isBaseLabel);
  return isBaseLabel(explicit);
}

/**
 * True only for a saved BSC report (made before RaptorX was Base-only), which has
 * extra BNB holder/safety sections to show.
 */
export function isBscForBnbAnalyticsSections(params: {
  explicitChain?: string | null;
  dexData?: any;
  contractAddress?: string | null;
}): boolean {
  const addr = (params.contractAddress ?? "").trim();
  if (addr && !addr.startsWith("0x")) return false;
  const label =
    (params.explicitChain ?? "").trim().toLowerCase() || chainIdsFromDexData(params.dexData)[0] || "";
  return label === "bsc" || label === "bnb" || label === "binance" || label === "56";
}
