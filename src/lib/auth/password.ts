import bcrypt from "bcryptjs";
import { MAX_PASSWORD_BYTES } from "@/lib/validation/auth";

export const BCRYPT_COST = 12;

/**
 * Precomputed dummy bcrypt hash (cost 12) used to equalize timing when login
 * fails because the email does not exist or belongs to an eval account.
 */
const DUMMY_PASSWORD_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKcEeO9gQ2g9mQ5hG8S0r7hJ2hK1m0p2q3r4u";

export async function hashPassword(plainPassword: string): Promise<string> {
  if (Buffer.byteLength(plainPassword, "utf8") > MAX_PASSWORD_BYTES) {
    throw new Error(`Password must not exceed ${MAX_PASSWORD_BYTES} bytes.`);
  }
  return bcrypt.hash(plainPassword, BCRYPT_COST);
}

export async function verifyPassword(
  plainPassword: string,
  passwordHash: string | null,
): Promise<boolean> {
  if (Buffer.byteLength(plainPassword, "utf8") > MAX_PASSWORD_BYTES) {
    return false;
  }
  const target = passwordHash ?? DUMMY_PASSWORD_HASH;
  const matched = await bcrypt.compare(plainPassword, target);
  return passwordHash !== null && matched;
}
