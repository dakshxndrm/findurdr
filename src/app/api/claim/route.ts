import { NextResponse } from "next/server";
import { signDoctorPortalToken } from "@/lib/auth-server";
import { issueOtpChallenge, normalizeIndianPhone, verifyOtpChallenge } from "@/lib/otp";
import { claimDoctorProfileInSupabase } from "@/lib/supabase-db";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action: "send_otp" | "verify_and_claim";
      fullName?: string;
      nmcRegNo?: string;
      imaNumber?: string;
      phone?: string;
      otp?: string;
      city?: string;
      locality?: string;
      address?: string;
      primarySpecialty?: string;
      qualifications?: string;
      consultationFee?: string;
      opdTimings?: string;
      websiteUrl?: string;
      bio?: string;
    };

    const nmcRegNo = (body.imaNumber || body.nmcRegNo || "").trim().toUpperCase();
    const phone = normalizeIndianPhone(body.phone || "");
    if (!nmcRegNo || !phone) {
      return NextResponse.json(
        { error: "IMA / Council registration number and clinic phone are required." },
        { status: 400 }
      );
    }

    if (body.action === "send_otp") {
      const issued = await issueOtpChallenge({ purpose: "claim", nmcRegNo, phone });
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
      purpose: "claim",
      nmcRegNo,
      phone,
      otp: body.otp || "",
    });
    if (!validOtp) {
      return NextResponse.json({ error: "Invalid or expired OTP." }, { status: 401 });
    }

    const quals = (body.qualifications || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const res = await claimDoctorProfileInSupabase({
      nmcRegNo,
      phone,
      fullName: body.fullName,
      city: body.city,
      locality: body.locality,
      address: body.address,
      primarySpecialty: body.primarySpecialty,
      qualifications: quals,
      consultationFee: body.consultationFee,
      opdTimings: body.opdTimings,
      websiteUrl: body.websiteUrl,
      bio: body.bio,
    });

    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }

    const doctorToken = signDoctorPortalToken({
      doctorId: res.doctorId,
      nmcRegNo,
      fullName: body.fullName?.trim() || nmcRegNo,
    });

    return NextResponse.json({
      ok: true,
      doctorId: res.doctorId,
      doctorToken,
      message: "Profile verified and updated as SELF_CLAIMED in Supabase.",
    });
  } catch (err) {
    console.error("POST /api/claim failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Claim request failed." }, { status: 500 });
  }
}
