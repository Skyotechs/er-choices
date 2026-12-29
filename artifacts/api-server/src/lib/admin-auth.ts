import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time check of a provided admin token against ADMIN_SECRET.
 * Both values are SHA-256 hashed first so timingSafeEqual always compares equal-length buffers.
 * Returns false if either value is missing, not a string, or empty.
 */
export function adminSecretMatches(provided: unknown, expected: unknown = process.env.ADMIN_SECRET): boolean {
  if (typeof provided !== "string" || typeof expected !== "string") return false;
  if (provided.length === 0 || expected.length === 0) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}
