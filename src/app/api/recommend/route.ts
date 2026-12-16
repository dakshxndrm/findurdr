import { NextResponse } from "next/server";
import { runClinicalTriage, type TriageInput, type RankingCategory } from "@/lib/clinical-triage";
import { verifyAndRankDoctorsWithLlm } from "@/lib/llm-doctor-verifier";
import { parseJsonBody } from "@/lib/rate-limit";
import { rankDoctorsByCategory } from "@/lib/ranking";
import { queryCandidateDoctorsForRecommend } from "@/lib/supabase-db";
import { resolveSpecialtyKey } from "@/lib/taxonomy";

const PUBLIC_DISCLAIMER =
  "Information is compiled from public sources and may be incomplete or outdated. This is not medical advice or a guarantee of quality. Please verify details with the clinic.";

export async function POST(req: Request) {
  const parsed = await parseJsonBody<Partial<TriageInput> & { sortBy?: RankingCategory }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {

    const city = (body.city || "Kota").trim();
    const input: TriageInput = {
      city,
      locality: body.locality || "Anywhere in Kota",
      bodyArea: body.bodyArea || "general",
      symptoms: Array.isArray(body.symptoms) ? body.symptoms : [],
      freeText: body.freeText || "",
      urgency: body.urgency || "few_days",
      careSetting: body.careSetting || "any",
      priority: body.priority || "overall",
      minRating: body.minRating,
      verifiedWebsiteOnly: body.verifiedWebsiteOnly,
    };

    // Privacy: do not log freeText symptoms
    const triage = await runClinicalTriage(input);
    const cityNorm = city.split(",")[0].trim();

    const relevantKeys = Array.from(
      new Set(
        [triage.primarySpecialty, ...triage.secondarySpecialties]
          .map((label) => resolveSpecialtyKey(label))
          .filter((k): k is string => Boolean(k))
      )
    );
    const dtos = await queryCandidateDoctorsForRecommend({
      city: cityNorm,
      specialtyKeys: relevantKeys,
      symptomKeywords: triage.extractedKeywords,
      limit: 50,
    });

    const sortBy = body.sortBy ?? input.priority;
    const relevantSpecialties = new Set([
      triage.primarySpecialty.toLowerCase(),
      ...triage.secondarySpecialties.map((s) => s.toLowerCase()),
    ]);
    let candidatePool = dtos.filter(
      (d) =>
        relevantSpecialties.has(d.primarySpecialty.toLowerCase()) ||
        (d.specialtyKey === "general_medicine" && triage.extractedKeywords.length > 0)
    );

    let urgentFallbackNotice: string | null = null;
    if (input.urgency === "urgent_today") {
      const openCandidates = candidatePool.filter(
        (d) =>
          d.isOpenNow ||
          Boolean(d.openingHours.morning) ||
          Boolean(d.openingHours.weekdayText?.length)
      );
      if (openCandidates.length > 0) {
        candidatePool = openCandidates;
      } else {
        urgentFallbackNotice =
          "No clinics confirmed open right now in this specialty—consider emergency-capable hospitals (Sudha Hospital, Kota Heart Institute, MBS Hospital, NMCH).";
      }
    }

    const preRanked = rankDoctorsByCategory(candidatePool, triage, input, sortBy);
    const verified = await verifyAndRankDoctorsWithLlm(
      {
        city: cityNorm,
        locality: input.locality,
        primarySpecialty: triage.primarySpecialty,
        secondarySpecialties: triage.secondarySpecialties,
        symptoms: input.symptoms,
        freeText: input.freeText,
        problemSummary: triage.problemSummary ?? triage.reasoning,
        urgency: input.urgency,
        careSetting: input.careSetting,
        priority: sortBy,
      },
      preRanked,
      { maxCandidates: 25, maxReturn: 20 }
    );

    const lowDataWarning = verified.doctors.length < 3;

    return NextResponse.json({
      triage,
      sortBy,
      totalFound: verified.doctors.length,
      lowDataWarning,
      urgentFallbackNotice,
      disclaimer: PUBLIC_DISCLAIMER,
      llmMeta: verified.llmMeta,
      doctors: verified.doctors,
    });
  } catch (err) {
    console.error("POST /api/recommend failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json(
      { error: "Unable to process recommendation request." },
      { status: 500 }
    );
  }
}
