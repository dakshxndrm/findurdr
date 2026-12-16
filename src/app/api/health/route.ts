import { NextResponse } from "next/server";
import { getHealthSummary } from "@/lib/supabase-db";

export const dynamic = "force-dynamic";

export async function GET() {
  const features = {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
    googleLive: Boolean(process.env.GOOGLE_PLACES_API_KEY?.trim()),
    firebase: Boolean(
      process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() &&
        process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() &&
        process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim()
    ),
  };

  try {
    const summary = await getHealthSummary();
    return NextResponse.json({
      ok: true,
      db: "connected",
      activeCity: summary.cities[0]?.city ?? "Kota",
      doctorCount: summary.doctorCount,
      cities: summary.cities,
      features,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        db: "error",
        error: err instanceof Error ? err.message : "Database unavailable",
        features,
      },
      { status: 503 }
    );
  }
}
