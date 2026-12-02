/**
 * GET (public, no sign-in) -> PnlCard: the shared snapshot.
 * DELETE (owner only) -> { deleted: true }; the link then returns 404.
 */
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/requireUser";
import { ApiError, handle, privateJson } from "@/lib/http/apiError";
import { clientIp, rateLimit } from "@/lib/http/rateLimit";
import type { DeletePnlCardResponse } from "@/lib/contracts/trading";
import { deleteCard, getCard } from "@/lib/trading/cards";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Ctx) {
  return handle(async () => {
    rateLimit(`pnl-card-read:${clientIp(request)}`, 120, 60_000);
    const card = await getCard((await params).id);
    if (!card) throw new ApiError(404, "NOT_FOUND", "This card doesn't exist or was deleted.");
    return NextResponse.json(card, { headers: { "Cache-Control": "public, max-age=60" } });
  });
}

export async function DELETE(request: Request, { params }: Ctx) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`pnl-card-delete:${user.id}`, 30, 60_000);
    if (!(await deleteCard(user.id, (await params).id))) {
      throw new ApiError(404, "NOT_FOUND", "This card doesn't exist or was deleted.");
    }
    const res: DeletePnlCardResponse = { deleted: true };
    return privateJson(res);
  });
}
