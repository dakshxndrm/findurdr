import { NextResponse } from "next/server";
import {
  CARD_PLACE_FIELDS,
  getLiveDetails,
  PROFILE_PLACE_FIELDS,
} from "@/lib/google-live";
import { queryDoctorByIdOrSlug } from "@/lib/supabase-db";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("mode") === "profile" ? "profile" : "card";

    const doctor = await queryDoctorByIdOrSlug(id);
    if (!doctor) {
      return NextResponse.json({ error: "Doctor not found." }, { status: 404 });
    }

    if (!doctor.googlePlaceId) {
      return NextResponse.json({
        source: "unavailable",
        placeId: "",
        mapsUrl: doctor.googleMapsUrl ?? null,
        reason: "no_place_id",
      });
    }

    const fields = mode === "profile" ? PROFILE_PLACE_FIELDS : CARD_PLACE_FIELDS;
    const live = await getLiveDetails(doctor.googlePlaceId, fields);
    return NextResponse.json(live);
  } catch (err) {
    console.error(
      "GET /api/doctors/[id]/live failed:",
      err instanceof Error ? err.message : "unknown"
    );
    return NextResponse.json(
      { source: "unavailable", placeId: "", mapsUrl: null, reason: "internal_error" },
      { status: 200 }
    );
  }
}
