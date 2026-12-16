import { NextResponse } from "next/server";
import type { RankingCategory } from "@/lib/clinical-triage";
import { rankDoctorsByCategory } from "@/lib/ranking";
import { getAvailableSpecialtiesInCity, queryDoctorsByCity } from "@/lib/supabase-db";
import { resolveSpecialtyKey } from "@/lib/taxonomy";

const VALID_CATEGORIES: RankingCategory[] = [
  "overall",
  "expertise",
  "trust",
  "transparency",
  "availability",
];

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const city = (searchParams.get("city") || "Kota").split(",")[0].trim();
    const specialty = (searchParams.get("specialty") || "All").trim();
    const locality = (searchParams.get("locality") || "Anywhere in Kota").trim();
    const rawCat = (searchParams.get("category") || "overall") as RankingCategory;
    const category: RankingCategory = VALID_CATEGORIES.includes(rawCat) ? rawCat : "overall";

    const specKey = specialty === "All" ? null : resolveSpecialtyKey(specialty) ?? specialty;
    const dtos = await queryDoctorsByCity(city, specKey, 5);

    const ranked = rankDoctorsByCategory(
      dtos,
      {
        primarySpecialty:
          specialty === "All" ? dtos[0]?.primarySpecialty || "General Physician" : specialty,
        secondarySpecialties: [],
        extractedKeywords: [],
      },
      {
        locality,
        urgency: "few_days",
        careSetting: "any",
        priority: category,
      },
      category
    );

    const availableSpecialties = await getAvailableSpecialtiesInCity(city);

    return NextResponse.json({
      city,
      specialty,
      category,
      availableSpecialties,
      doctors: ranked,
    });
  } catch (err) {
    console.error("GET /api/rankings failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Unable to load rankings." }, { status: 500 });
  }
}
