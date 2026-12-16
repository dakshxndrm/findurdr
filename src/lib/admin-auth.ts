import crypto from "node:crypto";

/** Constant-time verification of the `x-admin-password` header against `ADMIN_REVIEW_PASSWORD`. */
export function isAdminAuthorized(req: Request): boolean {
  const expected = process.env.ADMIN_REVIEW_PASSWORD?.trim();
  const provided = req.headers.get("x-admin-password")?.trim();
  if (!expected || !provided) return false;

  const expectedDigest = crypto.createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = crypto.createHash("sha256").update(provided, "utf8").digest();
  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}
