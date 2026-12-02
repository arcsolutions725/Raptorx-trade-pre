/**
 * Access check of the cron endpoints: "Authorization: Bearer <CRON_SECRET>",
 * which Vercel sends with its cron calls. Closed when CRON_SECRET is unset.
 */
import { timingSafeEqual } from "node:crypto";
import { ApiError } from "./apiError";

export function requireCron(request: Request): void {
  const secret = process.env.CRON_SECRET?.trim();
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) {
    throw new ApiError(401, "UNAUTHORIZED", "Not allowed.");
  }
}
