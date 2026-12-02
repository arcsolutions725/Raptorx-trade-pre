import { NextResponse } from "next/server";
import type { z } from "zod";
import type { ApiErrorBody, ApiErrorCode } from "@/lib/contracts/trading";

/**
 * An error the API may show to the user, with its HTTP status and the contract
 * error code (see API_ERROR_CODES in src/lib/contracts/trading.ts).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly fields?: Record<string, string>;
  /** Seconds, for 429 responses (sent as Retry-After). */
  readonly retryAfter?: number;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    fields?: Record<string, string>,
    retryAfter?: number,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfter = retryAfter;
  }
}

/**
 * Parses input with a contract schema. On failure throws a 400
 * VALIDATION_FAILED whose `fields` names each bad input. Messages come from the
 * schema, never from the input itself, so nothing the user sent is echoed back.
 */
export function parseOrThrow<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    // Unknown keys are reported without their names or values: a key sent by
    // mistake could itself be a secret, and must not be echoed or logged.
    const key = issue.code === "unrecognized_keys" ? "_" : issue.path.map(String).join(".") || "_";
    const message = issue.code === "unrecognized_keys" ? "Unknown fields are not allowed." : issue.message;
    if (!(key in fields)) fields[key] = message;
  }
  throw new ApiError(400, "VALIDATION_FAILED", "Some fields are invalid.", fields);
}

/** Largest JSON body these endpoints accept. */
const MAX_BODY_BYTES = 8 * 1024;

/** Reads a JSON body (at most 8 KB), or throws VALIDATION_FAILED. */
export async function readJson(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) throw new ApiError(400, "VALIDATION_FAILED", "The request body is too large.");
  let text: string;
  try {
    text = await request.text();
  } catch {
    throw new ApiError(400, "VALIDATION_FAILED", "The request body must be JSON.");
  }
  if (text.length > MAX_BODY_BYTES) throw new ApiError(400, "VALIDATION_FAILED", "The request body is too large.");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "VALIDATION_FAILED", "The request body must be JSON.");
  }
}

/**
 * A short, log-safe description of an error. viem errors embed the RPC URL
 * (which may contain a provider API key) and request bodies in `.message`, so
 * their `shortMessage` is used, and any URL left in the text is masked.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return typeof err === "string" ? err.slice(0, 300) : "unknown error";
  const short = (err as { shortMessage?: unknown }).shortMessage;
  const text = typeof short === "string" && short ? short : err.message;
  return `${err.name}: ${text}`.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, "<url>").slice(0, 300);
}

/** Private API responses are never cached by browsers or CDNs. */
export const NO_STORE = { "Cache-Control": "no-store, private" } as const;

/**
 * Any thrown value -> a contract error response. Unexpected errors become a
 * generic 500: details go to the server log, never to the client.
 */
export function errorResponse(err: unknown): NextResponse<ApiErrorBody> {
  if (err instanceof ApiError) {
    const body: ApiErrorBody = { error: err.message, code: err.code };
    if (err.fields) body.fields = err.fields;
    const headers: Record<string, string> = { ...NO_STORE };
    if (err.retryAfter) headers["Retry-After"] = String(err.retryAfter);
    return NextResponse.json(body, { status: err.status, headers });
  }
  console.error("[api] unexpected error:", describeError(err));
  return NextResponse.json(
    { error: "Something went wrong. Please try again.", code: "INTERNAL" },
    { status: 500, headers: NO_STORE },
  );
}

/** Runs a route handler and turns any error into a contract error response. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    return errorResponse(err);
  }
}

/** JSON response for private (signed-in) data. */
export function privateJson<T>(data: T, status = 200): NextResponse<T> {
  return NextResponse.json(data, { status, headers: NO_STORE });
}
