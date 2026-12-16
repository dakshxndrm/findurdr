import { NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import {
  listPendingFeedbackFromSupabase,
  listReviewQueueFromSupabase,
  moderatePatientFeedbackInSupabase,
  updateReviewQueueInSupabase,
} from "@/lib/supabase-db";

export async function GET(req: Request) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json(
      { error: "Unauthorized. Configure ADMIN_REVIEW_PASSWORD in .env and provide x-admin-password header." },
      { status: 401 }
    );
  }

  const [items, pendingFeedback] = await Promise.all([
    listReviewQueueFromSupabase(),
    listPendingFeedbackFromSupabase(),
  ]);
  return NextResponse.json({ items, pendingFeedback });
}

export async function PATCH(req: Request) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: {
    id?: string;
    type?: "queue" | "feedback";
    status?: "APPROVED" | "REJECTED";
    note?: string;
  };
  try {
    body = (await req.json()) as {
      id?: string;
      type?: "queue" | "feedback";
      status?: "APPROVED" | "REJECTED";
      note?: string;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body.id || !body.status || !["APPROVED", "REJECTED"].includes(body.status)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  if (body.type === "feedback") {
    const fb = await moderatePatientFeedbackInSupabase(body.id, body.status);
    if (!fb) {
      return NextResponse.json({ error: "Feedback item not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, feedback: fb });
  }

  const updated = await updateReviewQueueInSupabase(body.id, body.status, body.note);
  if (!updated) {
    return NextResponse.json({ error: "Queue item not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, item: updated });
}
