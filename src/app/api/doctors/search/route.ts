import { NextResponse } from "next/server";
import { verifyAndRankDoctorsWithLlm } from "@/lib/llm-doctor-verifier";
import { rankDoctorsByCategory } from "@/lib/ranking";
import { createIpRateLimiter, getClientIp } from "@/lib/rate-limit";
import { discoverDoctorOnlineAndSave } from "@/lib/search-web-fallback";
import {
  getDoctorSearchCache,
  recordDoctorSearchCache,
  searchDoctorsByName,
} from "@/lib/supabase-db";

const SEARCH_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const searchIpLimiter = createIpRateLimiter(5, 60_000);
const inFlightSearches = new Map<
  string,
  Promise<{ ok: boolean; sourcesUsed: string[]; savedCount: number }>
>();

function buildSearchCacheKey(query: string): string {
  const slug = query
    .toLowerCase()
    .replace(/\bdr\.?\s*/g, " ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return `doctor_search:${slug || "query"}`;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") || "").trim().slice(0, 100);
    const city = (searchParams.get("city") || "Kota, Rajasthan").trim().slice(0, 80);
    const fetchWeb = searchParams.get("fetchWeb") !== "false";

    if (q.length < 2) {
      return NextResponse.json(
        { error: "Enter at least 2 characters to search for a doctor." },
        { status: 400 }
      );
    }

    const dbDtos = await searchDoctorsByName(q, city, 5);
    if (dbDtos.length > 0) {
      const isDirectNameLookup = /^(dr\.?\s+)/i.test(q);
      const ranked = rankDoctorsByCategory(
        dbDtos,
        {
          primarySpecialty: dbDtos[0]?.primarySpecialty || "General Physician",
          secondarySpecialties: [],
          extractedKeywords: isDirectNameLookup ? [] : q.toLowerCase().split(/\s+/).filter((w) => w.length >= 3),
        },
        {
          locality: "Anywhere",
          urgency: "few_days",
          careSetting: "any",
          priority: "overall",
        },
        "overall"
      );

      const finalResult =
        !isDirectNameLookup && ranked.length > 2
          ? await verifyAndRankDoctorsWithLlm(
              {
                city: city.split(",")[0].trim() || "Kota",
                primarySpecialty: dbDtos[0]?.primarySpecialty || "General Physician",
                secondarySpecialties: [],
                symptoms: [],
                freeText: q,
              },
              ranked,
              { maxCandidates: 20, maxReturn: 15 }
            )
          : { doctors: ranked, llmMeta: null };

      return NextResponse.json({
        source: "database",
        query: q,
        city,
        totalFound: finalResult.doctors.length,
        llmMeta: finalResult.llmMeta,
        doctors: finalResult.doctors,
      });
    }

    const allowWebDiscovery =
      process.env.ENABLE_SEARCH_WEB_DISCOVERY === "true" && fetchWeb;

    if (!allowWebDiscovery || q.length < 3) {
      return NextResponse.json({
        source: "database",
        query: q,
        city,
        totalFound: 0,
        doctors: [],
        message: "No matching verified doctors found in the directory yet.",
      });
    }

    const cacheKey = buildSearchCacheKey(q);
    const cached = await getDoctorSearchCache(city, cacheKey);
    if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < SEARCH_COOLDOWN_MS) {
      return NextResponse.json({
        source: "database",
        query: q,
        city,
        totalFound: 0,
        cooldownActive: true,
        doctors: [],
        message: "This search was recently checked on the web with no new verified profiles.",
      });
    }

    if (!searchIpLimiter.check(getClientIp(req))) {
      return NextResponse.json(
        { error: "Too many live web lookups right now. Please wait a minute and try again." },
        { status: 429 }
      );
    }

    const flightKey = `${city.split(",")[0].trim().toLowerCase() || "kota"}|${cacheKey}`;
    let flight = inFlightSearches.get(flightKey);
    if (!flight) {
      flight = discoverDoctorOnlineAndSave(q, city).finally(() => {
        inFlightSearches.delete(flightKey);
      });
      inFlightSearches.set(flightKey, flight);
    }
    const col = await flight;
    const refreshedDtos = await searchDoctorsByName(q, city, 5);
    const sources = col.sourcesUsed.join(",");
    await recordDoctorSearchCache(city, cacheKey, refreshedDtos.length, sources || "none");

    const ranked = rankDoctorsByCategory(
      refreshedDtos,
      {
        primarySpecialty: refreshedDtos[0]?.primarySpecialty || "General Physician",
        secondarySpecialties: [],
        extractedKeywords: [],
      },
      {
        locality: "Anywhere",
        urgency: "few_days",
        careSetting: "any",
        priority: "overall",
      },
      "overall"
    );

    return NextResponse.json({
      source: "web",
      query: q,
      city,
      totalFound: ranked.length,
      doctors: ranked,
      collectionStatus: col,
    });
  } catch (err) {
    console.error("GET /api/doctors/search failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Doctor search failed." }, { status: 500 });
  }
}
