import { NextResponse } from "next/server";
import { issueOtpChallenge, normalizeIndianPhone, sha256Hex, verifyOtpChallenge } from "@/lib/otp";
import { checkOtpIpRateLimit, getClientIp, parseJsonBody } from "@/lib/rate-limit";
import { queueOptOutRequestInSupabase, recordOptOutInSupabase } from "@/lib/supabase-db";

export async function POST(req: Request) {
  const parsed = await parseJsonBody<{
    action?: "send_otp" | "verify_opt_out" | "request_review";
    nmcRegNo?: string;
    phone?: string;
    otp?: string;
    reason?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {

    const nmc = (body.nmcRegNo || "").trim().toUpperCase();
    const phone = body.phone ? normalizeIndianPhone(body.phone) : "";
    if (!nmc && !phone) {
      return NextResponse.json(
        { error: "Provide at least an NMC registration number or clinic phone number." },
        { status: 400 }
      );
    }

    if (body.action === "send_otp") {
      if (!phone) {
        return NextResponse.json(
          { error: "Clinic phone number is required to send an OTP. Submit without OTP to queue for admin review." },
          { status: 400 }
        );
      }
      if (!checkOtpIpRateLimit(getClientIp(req))) {
        return NextResponse.json(
          { error: "Too many OTP requests. Please wait a minute and try again." },
          { status: 429 }
        );
      }
      const issued = await issueOtpChallenge({
        purpose: "opt_out",
        nmcRegNo: nmc || "NONE",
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

    if (body.otp) {
      if (!phone) {
        return NextResponse.json({ error: "Phone is required for OTP verification." }, { status: 400 });
      }
      const validOtp = await verifyOtpChallenge({
        purpose: "opt_out",
        nmcRegNo: nmc || "NONE",
        phone,
        otp: body.otp,
      });
      if (!validOtp) {
        return NextResponse.json({ error: "Invalid or expired OTP." }, { status: 401 });
      }

      const profilesHidden = await recordOptOutInSupabase({
        nmcRegNo: nmc,
        phone,
        nmcHash: nmc ? sha256Hex(nmc) : null,
        phoneHash: phone ? sha256Hex(phone) : null,
        reason: body.reason?.trim() || "Doctor requested removal (OTP verified)",
      });

      return NextResponse.json({
        ok: true,
        queuedForReview: false,
        profilesHidden,
        message:
          "Opt-out verified and recorded in Supabase. Matching profiles are excluded from all searches and blocked from future re-ingestion.",
      });
    }

    const queued = await queueOptOutRequestInSupabase({
      nmcRegNo: nmc,
      phone,
      reason: body.reason?.trim() || "Doctor requested removal",
    });

    return NextResponse.json(
      {
        ok: true,
        queuedForReview: true,
        reviewQueueId: queued.queueId,
        profilesHidden: 0,
        message:
          "Removal request queued for manual verification in ReviewQueue. Profiles stay visible until verified via OTP or approved by an administrator.",
      },
      { status: 202 }
    );
  } catch (err) {
    console.error("POST /api/opt-out failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Opt-out request failed." }, { status: 500 });
  }
}
