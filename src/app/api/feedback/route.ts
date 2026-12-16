import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { checkFeedbackIpRateLimit, getClientIp, parseJsonBody } from "@/lib/rate-limit";
import { submitPatientFeedbackInSupabase } from "@/lib/supabase-db";
import { TAXONOMY } from "@/lib/taxonomy";

const ALLOWED_CARE_SIGNALS = new Set([
  "listens_patiently",
  "clear_explanation",
  "honest_minimal_tests",
  "clean_clinic",
  "long_wait",
  "expensive",
  "rude",
  "good_follow_up",
]);

const PROFANITY_RE = /\b(fuck|shit|bitch|asshole|bastard|madarchod|behenchod|chutiya)\b/i;
const PII_PHONE_RE = /(?:\+?\d[\s-]?){8,14}/;
const PII_EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

export async function POST(req: Request) {
  const parsed = await parseJsonBody<{
    doctorId?: string;
    conditionTags?: unknown;
    rating?: unknown;
    careSignals?: unknown;
    comment?: unknown;
    website?: string; // honeypot
    deviceToken?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {

    // Honeypot check: silently pretend success without writing
    if (typeof body.website === "string" && body.website.trim().length > 0) {
      return NextResponse.json({ ok: true, status: "PENDING" });
    }

    const ip = getClientIp(req);
    if (!checkFeedbackIpRateLimit(ip)) {
      return NextResponse.json(
        { error: "Too many feedback submissions. Please wait a minute." },
        { status: 429 }
      );
    }

    const doctorId = (body.doctorId || "").trim();
    const rating = Number(body.rating);
    if (!doctorId || !Number.isInteger(rating) || rating < 1 || rating > 5) {
      return NextResponse.json(
        { error: "Valid doctorId and integer rating (1-5) are required." },
        { status: 400 }
      );
    }

    const validConditions = new Set([
      ...Object.keys(TAXONOMY.conditions),
      ...Object.keys(TAXONOMY.procedures),
    ]);
    const conditionTags = Array.isArray(body.conditionTags)
      ? body.conditionTags
          .map((t) => String(t).trim())
          .filter((t) => validConditions.has(t))
          .slice(0, 5)
      : [];

    const careSignals = Array.isArray(body.careSignals)
      ? body.careSignals
          .map((s) => String(s).trim())
          .filter((s) => ALLOWED_CARE_SIGNALS.has(s))
          .slice(0, 6)
      : [];

    const rawComment = typeof body.comment === "string" ? body.comment.trim() : "";
    if (rawComment.length > 300) {
      return NextResponse.json(
        { error: "Comment must be 300 characters or fewer." },
        { status: 400 }
      );
    }
    if (rawComment && (PROFANITY_RE.test(rawComment) || PII_PHONE_RE.test(rawComment) || PII_EMAIL_RE.test(rawComment))) {
      return NextResponse.json(
        { error: "Please avoid profanity, phone numbers, or email addresses in comments." },
        { status: 400 }
      );
    }

    const rawDevice = `${ip}|${req.headers.get("user-agent") || ""}|${(body.deviceToken || "").trim()}`;
    const deviceHash = crypto.createHash("sha256").update(rawDevice, "utf8").digest("hex");

    const res = await submitPatientFeedbackInSupabase({
      doctorId,
      conditionTags,
      rating,
      careSignals,
      comment: rawComment || null,
      deviceHash,
    });

    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }

    return NextResponse.json({
      ok: true,
      feedbackId: res.feedbackId,
      status: res.moderationStatus,
      message:
        res.moderationStatus === "APPROVED"
          ? "Thank you! Your anonymous patient feedback has been recorded."
          : "Thank you! Your comment is queued for moderation before public display.",
    });
  } catch (err) {
    console.error("POST /api/feedback failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Unable to submit feedback." }, { status: 500 });
  }
}
