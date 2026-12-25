import { z } from "zod";
import { requireUser } from "@/lib/auth/requireUser";
import { handle, parseOrThrow, privateJson, readJson } from "@/lib/http/apiError";
import { rateLimit } from "@/lib/http/rateLimit";
import { cancelAllLimitOrders, createLimitOrders, listLimitOrders } from "@/lib/limitOrders/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 45;

const levelSchema = z.object({
  side: z.enum(["buy", "sell"]),
  mode: z.enum(["price", "cap"]),
  quote: z.enum(["USDC", "WETH"]),
  inputRaw: z.string().regex(/^[1-9][0-9]{0,77}$/),
  target: z.string().min(1).max(40),
  priceGuard: z.string().min(1).max(40),
  minOutRaw: z.string().regex(/^[1-9][0-9]{0,77}$/),
  expiry: z.enum(["1h", "24h", "7d", "30d"]),
  expiryUnix: z.string().regex(/^[1-9][0-9]{0,12}$/),
  nonce: z.string().regex(/^[1-9][0-9]{0,77}$/),
  signature: z.string().regex(/^0x[a-fA-F0-9]{130}$/),
});

const createSchema = z.object({
  tokenAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  idempotencyKey: z.string().min(8).max(80),
  levels: z.array(levelSchema).min(1).max(8),
});

export async function GET(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-list:${user.id}`, 60, 60_000);
    const token = new URL(request.url).searchParams.get("token") ?? undefined;
    return privateJson(await listLimitOrders(user.id, token || undefined));
  });
}

export async function POST(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-create:${user.id}`, 20, 60_000);
    const body = parseOrThrow(createSchema, await readJson(request));
    return privateJson(await createLimitOrders(user.id, body));
  });
}

export async function DELETE(request: Request) {
  return handle(async () => {
    const { user } = await requireUser(request);
    rateLimit(`limit-cancel-all:${user.id}`, 20, 60_000);
    const token = new URL(request.url).searchParams.get("token") ?? undefined;
    return privateJson(await cancelAllLimitOrders(user.id, token || undefined));
  });
}
