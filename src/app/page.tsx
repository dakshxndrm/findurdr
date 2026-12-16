import { queryDoctorsByCity } from "@/lib/supabase-db";
import { rankDoctorsByCategory, type RankedDoctor } from "@/lib/ranking";
import { HomeDirectoryClient } from "@/components/HomeDirectoryClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialDoctors: RankedDoctor[] = [];
  try {
    const dtos = await queryDoctorsByCity("Kota", null, 5);
    initialDoctors = rankDoctorsByCategory(
      dtos,
      {
        primarySpecialty: dtos[0]?.primarySpecialty || "General Physician",
        secondarySpecialties: [],
        extractedKeywords: [],
      },
      {
        locality: "Anywhere in Kota",
        urgency: "few_days",
        careSetting: "any",
        priority: "overall",
      },
      "overall"
    ).slice(0, 18);
  } catch {
    initialDoctors = [];
  }

  return <HomeDirectoryClient initialDoctors={initialDoctors} />;
}
