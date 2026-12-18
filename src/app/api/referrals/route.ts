/**
 * GET -> ReferralsSummary: the signed-in user's invite link, the traders who joined with it, their swap
 * volume and fees (last 30 days), and earnings (all 0 until the program's earnings go live).
 * See src/lib/contracts/referrals.ts and src/lib/referrals/program.ts.
 */
import { requireUser } from "@/lib/auth/requireUser";
import { handle, privateJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { referralsSummary } from "@/lib/referrals/server";
import { requestSite } from "@/lib/referrals/program";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`referrals:${user.id}`, 60, 60_000);
    return privateJson(await referralsSummary(user, requestSite(request)));
  });
}
