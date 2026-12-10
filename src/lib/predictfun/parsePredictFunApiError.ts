import { predictFunApiErrorText, readPredictFunApiErrorBody } from "@/lib/predictfun/predictFunTx";

/**
 * User-facing message from a Predict.fun JSON error body
 * (`{ success: false, code: <http status>, error: "<stable code>", message }`, dev.predict.fun/resources/errors).
 */
export function parsePredictFunApiErrorText(detail: string, fallback: string, status?: number): string {
  const raw = String(detail ?? "").trim();
  if (!raw) return status === 401 || status === 429 ? predictFunApiErrorText("", "", status) : fallback;
  const parsed = readPredictFunApiErrorBody(raw);
  if (parsed) return predictFunApiErrorText(parsed.code, parsed.message, status);
  if (/unauthorized|authorization error/i.test(raw)) return predictFunApiErrorText("unauthorized");
  return raw.length > 200 ? `${raw.slice(0, 200)}…` : raw;
}

/** The stable `error` code of a Predict.fun error body ("create_order_…", "unauthorized"), or "". */
export function parsePredictFunApiErrorCode(detail: string): string {
  return readPredictFunApiErrorBody(String(detail ?? ""))?.code ?? "";
}
