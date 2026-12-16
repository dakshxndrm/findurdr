import { NextResponse } from "next/server";
import { signDoctorPortalToken, verifyDoctorPortalToken } from "@/lib/auth-server";
import { listDoctorBookedAppointments } from "@/lib/appointments-db";
import { issueOtpChallenge, normalizeIndianPhone, verifyOtpChallenge } from "@/lib/otp";
import { checkOtpIpRateLimit, getClientIp, parseJsonBody } from "@/lib/rate-limit";
import { getPool, matchDoctorRegisteredPhone } from "@/lib/supabase-db";

export async function GET(req: Request) {
  const token = req.headers.get("x-doctor-token");
  const doctor = verifyDoctorPortalToken(token);
  if (!doctor) {
    return NextResponse.json(
      { error: "Verified doctor session required to inspect booked patient visits." },
      { status: 401 }
    );
  }

  try {
    const appointments = await listDoctorBookedAppointments(doctor.doctorId);
    return NextResponse.json({
      ok: true,
      doctor,
      accessLevel: "read_only",
      appointments,
    });
  } catch (err) {
    console.error(
      "GET /api/doctor-portal/appointments failed:",
      err instanceof Error ? err.message : "unknown"
    );
    return NextResponse.json({ error: "Unable to load doctor appointments." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const parsed = await parseJsonBody<{
    action: "send_otp" | "verify_login";
    nmcRegNo?: string;
    phone?: string;
    otp?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {
    const nmcRegNo = (body.nmcRegNo || "").trim().toUpperCase();
    const phone = normalizeIndianPhone(body.phone || "");
    if (!nmcRegNo || !phone) {
      return NextResponse.json(
        { error: "NMC / IMA registration number and clinic phone are required." },
        { status: 400 }
      );
    }

    if (body.action === "send_otp") {
      if (!checkOtpIpRateLimit(getClientIp(req))) {
        return NextResponse.json(
          { error: "Too many OTP requests. Please wait a minute and try again." },
          { status: 429 }
        );
      }
      const issued = await issueOtpChallenge({
        purpose: "doctor_portal",
        nmcRegNo,
        phone,
      });
      if (!issued.ok) {
        return NextResponse.json({ error: issued.error }, { status: issued.status });
      }
      return NextResponse.json({
        ok: true,
        message: issued.devOtpHint
          ? "Verification OTP generated (dev mode)."
          : "Verification OTP sent via SMS.",
        devOtpHint: issued.devOtpHint,
      });
    }

    const validOtp = await verifyOtpChallenge({
      purpose: "doctor_portal",
      nmcRegNo,
      phone,
      otp: body.otp || "",
    });
    if (!validOtp) {
      return NextResponse.json({ error: "Invalid or expired OTP." }, { status: 401 });
    }

    const pool = getPool();
    const docRes = await pool.query<{
      id: string;
      fullName: string;
      phone: string | null;
      personalMobile: string | null;
    }>(
      `SELECT d.id, d."fullName", d.phone, p."personalMobile"
       FROM "Doctor" d
       LEFT JOIN "DoctorPrivateContact" p ON p."doctorId" = d.id
       WHERE UPPER(d."nmcRegNo") = $1 OR UPPER(d."imaNumber") = $1
       LIMIT 1`,
      [nmcRegNo]
    );
    const doc = docRes.rows[0];
    if (!doc) {
      return NextResponse.json(
        {
          error:
            "No directory profile matched that NMC/IMA number yet. Use Claim Profile above first to link your clinic.",
        },
        { status: 404 }
      );
    }

    if (!matchDoctorRegisteredPhone([doc.phone, doc.personalMobile], phone)) {
      return NextResponse.json(
        {
          error:
            "Phone number does not match the doctor's verified contact on file. Claim your profile or contact support first.",
        },
        { status: 403 }
      );
    }

    let doctorToken: string;
    try {
      doctorToken = signDoctorPortalToken({
        doctorId: doc.id,
        nmcRegNo,
        fullName: doc.fullName,
      });
    } catch {
      return NextResponse.json(
        { error: "Doctor portal session secret is not configured in production." },
        { status: 503 }
      );
    }
    const appointments = await listDoctorBookedAppointments(doc.id);

    return NextResponse.json({
      ok: true,
      doctorToken,
      doctor: {
        doctorId: doc.id,
        nmcRegNo,
        fullName: doc.fullName,
      },
      accessLevel: "read_only",
      appointments,
    });
  } catch (err) {
    console.error(
      "POST /api/doctor-portal/appointments failed:",
      err instanceof Error ? err.message : "unknown"
    );
    return NextResponse.json({ error: "Doctor portal login failed." }, { status: 500 });
  }
}
