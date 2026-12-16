import crypto from "node:crypto";
import { getPool } from "./supabase-db";

export type OtpPurpose = "claim" | "opt_out" | "doctor_portal";

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

let otpTableInitialized = false;

export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.startsWith("91")) return `+${digits}`;
  return raw.trim();
}

export function sha256Hex(val: string): string {
  return crypto.createHash("sha256").update(val.trim().toLowerCase(), "utf8").digest("hex");
}

function hashOtp(challengeKey: string, code: string): string {
  return crypto.createHash("sha256").update(`${challengeKey}:${code}`, "utf8").digest("hex");
}

async function ensureOtpTable() {
  if (otpTableInitialized) return;
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "OtpChallenge" (
      "challengeKey" TEXT PRIMARY KEY,
      "codeHash" TEXT NOT NULL,
      "nmcRegNo" TEXT NOT NULL,
      "phone" TEXT NOT NULL,
      "purpose" TEXT NOT NULL DEFAULT 'claim',
      "attempts" INTEGER NOT NULL DEFAULT 0,
      "expiresAt" TIMESTAMPTZ NOT NULL,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  otpTableInitialized = true;
}

async function sendOtpSms(phone: string, code: string, purpose: OtpPurpose): Promise<boolean> {
  const webhook = process.env.SMS_WEBHOOK_URL?.trim();
  if (!webhook) return false;
  const resp = await fetch(webhook, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      phone,
      purpose,
      message: `Your FindUrDr verification code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`,
    }),
  });
  return resp.ok;
}

export async function issueOtpChallenge(params: {
  purpose: OtpPurpose;
  nmcRegNo: string;
  phone: string;
}): Promise<{ ok: true; devOtpHint?: string } | { ok: false; error: string; status: number }> {
  const isProd = process.env.NODE_ENV === "production";
  const hasSmsProvider = Boolean(process.env.SMS_WEBHOOK_URL?.trim());
  if (isProd && !hasSmsProvider) {
    return {
      ok: false,
      error: "SMS OTP provider (SMS_WEBHOOK_URL) is not configured for production.",
      status: 503,
    };
  }

  await ensureOtpTable();
  const pool = getPool();
  const challengeKey = `${params.purpose}|${params.nmcRegNo}|${params.phone}`;
  const code = String(crypto.randomInt(100000, 999999));
  const codeHash = hashOtp(challengeKey, code);

  // Purge expired rows on every write so the OTP table stays bounded.
  await pool.query(`DELETE FROM "OtpChallenge" WHERE "expiresAt" < NOW()`);
  await pool.query(
    `INSERT INTO "OtpChallenge" ("challengeKey", "codeHash", "nmcRegNo", phone, purpose, attempts, "expiresAt", "createdAt")
     VALUES ($1, $2, $3, $4, $5, 0, NOW() + ($6 || ' minutes')::interval, NOW())
     ON CONFLICT ("challengeKey") DO UPDATE SET
       "codeHash" = EXCLUDED."codeHash",
       "nmcRegNo" = EXCLUDED."nmcRegNo",
       phone = EXCLUDED.phone,
       purpose = EXCLUDED.purpose,
       attempts = 0,
       "expiresAt" = EXCLUDED."expiresAt",
       "createdAt" = NOW()`,
    [challengeKey, codeHash, params.nmcRegNo, params.phone, params.purpose, String(OTP_TTL_MINUTES)]
  );

  if (hasSmsProvider) {
    const delivered = await sendOtpSms(params.phone, code, params.purpose);
    if (!delivered) {
      return { ok: false, error: "Failed to deliver verification SMS.", status: 502 };
    }
    return { ok: true };
  }

  console.info(`[FindUrDr Dev OTP] ${challengeKey} -> ${code}`);
  return { ok: true, devOtpHint: code };
}

export async function verifyOtpChallenge(params: {
  purpose: OtpPurpose;
  nmcRegNo: string;
  phone: string;
  otp: string;
}): Promise<boolean> {
  const trimmedOtp = params.otp.trim();
  if (!trimmedOtp) return false;

  await ensureOtpTable();
  const pool = getPool();
  const challengeKey = `${params.purpose}|${params.nmcRegNo}|${params.phone}`;

  const { rows } = await pool.query<{
    codeHash: string;
    attempts: number;
    expiresAt: Date;
  }>(
    `SELECT "codeHash", attempts, "expiresAt" FROM "OtpChallenge" WHERE "challengeKey" = $1 LIMIT 1`,
    [challengeKey]
  );
  if (rows.length === 0) return false;

  const row = rows[0];
  if (Date.now() > new Date(row.expiresAt).getTime() || row.attempts >= MAX_OTP_ATTEMPTS) {
    await pool.query(`DELETE FROM "OtpChallenge" WHERE "challengeKey" = $1`, [challengeKey]);
    return false;
  }

  const candidateBuf = Buffer.from(hashOtp(challengeKey, trimmedOtp), "hex");
  const expectedBuf = Buffer.from(row.codeHash, "hex");
  const matches =
    candidateBuf.length === expectedBuf.length && crypto.timingSafeEqual(candidateBuf, expectedBuf);

  if (!matches) {
    await pool.query(
      `UPDATE "OtpChallenge" SET attempts = attempts + 1 WHERE "challengeKey" = $1`,
      [challengeKey]
    );
    return false;
  }

  await pool.query(`DELETE FROM "OtpChallenge" WHERE "challengeKey" = $1`, [challengeKey]);
  return true;
}

/** Test-only hook so unit tests can skip one-time DDL caching across mocked pools. */
export function resetOtpTableCacheForTests() {
  otpTableInitialized = false;
}
