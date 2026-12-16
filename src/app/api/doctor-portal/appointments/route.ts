import { NextResponse } from "next/server";
import { signDoctorPortalToken, verifyDoctorPortalToken } from "@/lib/auth-server";
import { listDoctorBookedAppointments } from "@/lib/appointments-db";
import { issueOtpChallenge, normalizeIndianPhone, verifyOtpChallenge } from "@/lib/otp";
import { getPool } from "@/lib/supabase-db";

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
  try {
    const body = (await req.json()) as {
      action: "send_otp" | "verify_login";
      nmcRegNo?: string;
      phone?: string;
      otp?: string;
    };

    const nmcRegNo = (body.nmcRegNo || "").trim().toUpperCase();
    const phone = normalizeIndianPhone(body.phone || "");
    if (!nmcRegNo || !phone) {
      return NextResponse.json(
        { error: "NMC / IMA registration number and clinic phone are required." },
        { status: 400 }
      );
    }

    if (body.action === "send_otp") {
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
    const docRes = await pool.query<{ id: string; fullName: string }>(
      `SELECT id, "fullName" FROM "Doctor"
       WHERE UPPER("nmcRegNo") = $1 OR UPPER("imaNumber") = $1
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

    const doctorToken = signDoctorPortalToken({
      doctorId: doc.id,
      nmcRegNo,
      fullName: doc.fullName,
    });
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
