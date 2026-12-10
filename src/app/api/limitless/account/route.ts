/**
 * The signed-in user's Limitless sub-account for one of their wallets (EOA mode, created on the first trade).
 *
 * GET  ?address=0x…  -> LimitlessAccountStatus: "ready", "needs_signature" (with Limitless's signing message to
 *                       sign), or "taken" (the wallet has its own Limitless profile, which can't trade through us).
 * POST { address, signingMessage (0x hex of the UTF-8 message), signature } -> "ready" | "taken".
 *
 * Signed-in RaptorX user only (Privy token); the wallet must be one of theirs in Privy.
 * 503 NOT_CONFIGURED until the partner token is set.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { readJson, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import type { LimitlessAccountStatus } from "@/lib/limitless/contract";
import {
  createSubAccount,
  fetchSigningMessage,
  findSubAccount,
  isKnownTaken,
  isLimitlessTradingConfigured,
  LimitlessApiError,
  limitlessHandle,
  notConfigured,
  requireUserWallet,
} from "@/lib/limitless/partner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return limitlessHandle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`limitless-account:${user.id}`, 60, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();
    const address = await requireUserWallet(privyId, new URL(request.url).searchParams.get("address"));

    let body: LimitlessAccountStatus;
    if (await findSubAccount(address)) body = { status: "ready" };
    else if (isKnownTaken(address)) body = { status: "taken" };
    else body = { status: "needs_signature", signingMessage: await fetchSigningMessage() };
    return privateJson(body);
  });
}

const HEX = /^0x(?:[0-9a-fA-F]{2}){1,4000}$/;
const SIG = /^0x(?:[0-9a-fA-F]{2}){64,1024}$/;

export async function POST(request: Request) {
  return limitlessHandle(async () => {
    const { user, privyId } = await requireUser(request);
    rateLimit(`limitless-account-create:${user.id}`, 10, 60_000);
    if (!isLimitlessTradingConfigured()) throw notConfigured();

    const input = (await readJson(request)) as { address?: unknown; signingMessage?: unknown; signature?: unknown };
    const address = await requireUserWallet(privyId, input.address);
    if (typeof input.signingMessage !== "string" || !HEX.test(input.signingMessage)) {
      throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid signing message.");
    }
    if (typeof input.signature !== "string" || !SIG.test(input.signature)) {
      throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid signature.");
    }
    // the message must be Limitless's own sign-in text (it carries their nonce; Limitless checks it too)
    const text = Buffer.from(input.signingMessage.slice(2), "hex").toString("utf8");
    if (!/limitless/i.test(text) || !/nonce/i.test(text)) {
      throw new LimitlessApiError(400, "VALIDATION_FAILED", "Invalid signing message.");
    }

    const result = await createSubAccount(address, input.signingMessage, input.signature);
    const body: LimitlessAccountStatus = result.status === "ready" ? { status: "ready" } : { status: "taken" };
    return privateJson(body);
  });
}
