import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/apiError";
import { getPrivyClient } from "./privy";

/** The token from "Authorization: Bearer <token>", or null. */
function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header.trim()) : null;
  return match ? match[1] : null;
}

export interface AuthedUser {
  user: User;
  /** Privy user id (did:privy:...), from the verified token. */
  privyId: string;
}

/**
 * The signed-in user for this request, from their Privy access token.
 *
 * The user is never taken from the request body, query string or any other
 * header, so one user can't act as another. Throws ApiError 401 when the token
 * is missing, invalid or expired, or when no RaptorX account matches it.
 *
 * Optional: set PRIVY_VERIFICATION_KEY (the verification key shown in the
 * Privy dashboard) to verify tokens locally instead of fetching the key from
 * Privy.
 */
export async function requireUser(request: Request): Promise<AuthedUser> {
  const token = bearerToken(request);
  if (!token) throw new ApiError(401, "UNAUTHORIZED", "Sign in to continue.");

  let privyId: string;
  try {
    const claims = await getPrivyClient().verifyAuthToken(
      token,
      process.env.PRIVY_VERIFICATION_KEY || undefined,
    );
    privyId = claims.userId;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(401, "UNAUTHORIZED", "Your session has expired. Sign in again.");
  }

  const user = await prisma.user.findUnique({ where: { privyId } });
  if (!user) {
    throw new ApiError(401, "UNAUTHORIZED", "No RaptorX account for this sign-in. Sign in again.");
  }
  return { user, privyId };
}
