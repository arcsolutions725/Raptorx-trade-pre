/**
 * POST { code } -> { code, link }: changes the signed-in user's referral code (4–16 letters or numbers,
 * stored upper case). The old code keeps working for links already shared.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import type { UpdateReferralCodeResponse } from "@/lib/contracts/referrals";
import { referralLink, requestSite } from "@/lib/referrals/program";
import { changeReferralCode } from "@/lib/referrals/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`referral-code:${user.id}`, 10, 60 * 60_000);
    const body = (await readJson(request)) as { code?: unknown } | null;
    const code = await changeReferralCode(user, body?.code);
    return privateJson<UpdateReferralCodeResponse>({ code, link: referralLink(code, requestSite(request)) });
  });
}
