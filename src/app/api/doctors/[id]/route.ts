import { NextResponse } from "next/server";
import { queryDoctorByIdOrSlug } from "@/lib/supabase-db";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const doctor = await queryDoctorByIdOrSlug(id);

    if (!doctor) {
      return NextResponse.json({ error: "Doctor not found." }, { status: 404 });
    }

    return NextResponse.json({ doctor });
  } catch (err) {
    console.error("GET /api/doctors/[id] failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Unable to fetch doctor details." }, { status: 500 });
  }
}
