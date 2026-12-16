import { queryDoctorsByCity } from "@/lib/supabase-db";
import { rankDoctorsByCategory, type RankedDoctor } from "@/lib/ranking";
import { resolveSpecialtyKey } from "@/lib/taxonomy";
import { RankingsClient } from "@/components/RankingsClient";

export const dynamic = "force-dynamic";

export default async function RankingsPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; specialty?: string }>;
}) {
  const sp = await searchParams;
  const city = (sp.city || "Kota").split(",")[0].trim() || "Kota";
  const specialty = (sp.specialty || "All").trim() || "All";
  const specKey =
    specialty === "All" ? null : resolveSpecialtyKey(specialty) ?? specialty;

  let initialDoctors: RankedDoctor[] = [];
  try {
    const dtos = await queryDoctorsByCity(city, specKey, 5);
    initialDoctors = rankDoctorsByCategory(
      dtos,
      {
        primarySpecialty:
          specialty === "All"
            ? dtos[0]?.primarySpecialty || "General Physician"
            : specialty,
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
    );
  } catch {
    initialDoctors = [];
  }

  return (
    <RankingsClient
      initialDoctors={initialDoctors}
      initialCity={city}
      initialSpecialty={specialty}
    />
  );
}
