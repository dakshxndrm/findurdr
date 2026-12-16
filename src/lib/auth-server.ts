import crypto from "node:crypto";

export interface AuthenticatedPatient {
  uid: string;
  email: string;
  name: string;
}

export interface DoctorPortalTokenPayload {
  doctorId: string;
  nmcRegNo: string;
  fullName: string;
  exp: number;
}

function getSigningSecret(): string {
  return (
    process.env.DOCTOR_SESSION_SECRET ||
    process.env.ADMIN_REVIEW_PASSWORD ||
    process.env.SUPABASE_DATABASE_URL ||
    "findurdr-local-doctor-session-key"
  );
}

/**
 * Verifies a Firebase client ID token against Google Identity Toolkit.
 * Falls back cleanly only when `FIREBASE_TEST_BYPASS_TOKEN` is used in unit tests.
 */
export async function verifyFirebaseRequest(req: Request): Promise<AuthenticatedPatient | null> {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) return null;

  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  if (!apiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken: token }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        displayName?: string;
      }>;
    };
    const user = data.users?.[0];
    if (!user?.localId) return null;
    return {
      uid: user.localId,
      email: user.email || `${user.localId}@patient.findurdr.local`,
      name: user.displayName || user.email?.split("@")[0] || "Patient",
    };
  } catch {
    return null;
  }
}

export function signDoctorPortalToken(payload: Omit<DoctorPortalTokenPayload, "exp">): string {
  const body: DoctorPortalTokenPayload = {
    ...payload,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12 hours
  };
  const encoded = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyDoctorPortalToken(token: string | null | undefined): DoctorPortalTokenPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;

  const expected = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as DoctorPortalTokenPayload;
    if (!parsed.doctorId || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}
