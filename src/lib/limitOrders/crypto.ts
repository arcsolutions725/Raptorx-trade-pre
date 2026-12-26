/**
 * Encrypt stored limit-order signatures. Plain 0x signatures from earlier
 * rows are still readable so a deploy does not strand open orders.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "enc:v1:";

function key(): Buffer {
  const secret = process.env.LIMIT_ORDER_SECRET?.trim() || process.env.PRIVY_APP_SECRET?.trim();
  if (!secret) throw new Error("Limit-order signatures need LIMIT_ORDER_SECRET or PRIVY_APP_SECRET.");
  return createHash("sha256").update(secret).digest();
}

export function encryptSignature(signature: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const encrypted = Buffer.concat([cipher.update(signature, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSignature(stored: string): string {
  if (stored.startsWith("0x")) return stored;
  if (!stored.startsWith(PREFIX)) throw new Error("Stored signature is not readable.");
  const [ivB64, tagB64, dataB64] = stored.slice(PREFIX.length).split(":");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}
