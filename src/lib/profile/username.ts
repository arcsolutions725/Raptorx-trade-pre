/**
 * Rules for a username the user picks (profile "Edit profile", PATCH /api/user/profile). Pure: shared by the
 * route and the form (tested in username.test.mjs).
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

/** Names only RaptorX itself may use: a trader can't pass as staff or as the product. */
const RESERVED = /^(?:raptor_?x|rex|claw|admin|administrator|support|help|mod|moderator|official|staff|team|system|null|undefined)(?:_?\d*)?$/i;
const POSES_AS_STAFF = /raptor_?x|(?:^|_)(?:admin|support|official|staff)(?:_|$)/i;

/** Why the name can't be used, or null when it can. `current` (the user's own name today) is always allowed. */
export function usernameProblem(name: string, current?: string | null): string | null {
  if (current != null && name === current) return null;
  if (name.length < USERNAME_MIN || name.length > USERNAME_MAX) {
    return `Use ${USERNAME_MIN} to ${USERNAME_MAX} characters.`;
  }
  if (!/^[A-Za-z0-9_]+$/.test(name)) return "Use letters, numbers and underscores only.";
  if (/^_|_$|__/.test(name)) return "Underscores can't start or end the name, or come in twos.";
  if (RESERVED.test(name) || POSES_AS_STAFF.test(name)) return "That name is reserved.";
  return null;
}

/** The typed name as it is saved: no spaces around it and no leading @ (a pasted handle). */
export function cleanUsername(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/^@+/, "") : "";
}

/** The image types a profile picture may be, read from the file's first bytes (not its name or header). */
export function sniffImageType(b: Uint8Array): "image/webp" | "image/png" | "image/jpeg" | null {
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    return "image/webp";
  }
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** Largest picture the server keeps (the browser sends a 256x256 image, usually 10-40 KB). */
export const AVATAR_MAX_BYTES = 200 * 1024;
