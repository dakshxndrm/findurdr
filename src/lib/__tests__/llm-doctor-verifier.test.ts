import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetTriageAiCacheForTests,
  runClinicalTriage,
} from "@/lib/clinical-triage";
import {
  resetLlmVerifierCacheForTests,
  verifyAndRankDoctorsWithLlm,
} from "@/lib/llm-doctor-verifier";
import type { RankedDoctor } from "@/lib/ranking";

function makeRankedDoctor(overrides: Partial<RankedDoctor>): RankedDoctor {
  return {
    id: "doc_1",
    slug: "dr-test-kota",
    name: "Dr. Test",
    qualifications: "MBBS, MS Ortho",
    yearsExperience: 12,
    primarySpecialty: "Orthopedics",
    specialtyKey: "orthopedics",
    specialtyConfidence: 0.9,
    verificationStatus: "IMA_VERIFIED",
    googlePlaceId: null,
    matchConfidence: null,
    imaNumber: "IMA-1",
    imaBranch: "Kota",
    clinicName: "Test Ortho Clinic",
    nmcRegNo: null,
    profileCompleteness: 0.85,
    lastVerifiedAt: "2026-12-16T00:00:00Z",
    subSpecialties: ["Knee Pain"],
    city: "Kota",
    locality: "Talwandi",
    address: "12 Talwandi, Kota",
    latitude: 25.15,
    longitude: 75.84,
    phone: "+917442411111",
    websiteUrl: "https://testortho.in",
    bookingUrl: null,
    googleMapsUrl: "https://www.google.com/maps/search/?api=1&query=Test",
    bio: "Orthopedic & joint replacement specialist.",
    consultationFee: "₹500",
    practiceType: "clinic",
    telehealthAvailable: false,
    reviewSummary: null,
    careStyleTags: [],
    rating: 4.5,
    reviewCount: 10,
    openingHours: { weekdayText: ["Mon-Sat 10:00 AM - 2:00 PM"] },
    isOpenNow: false,
    dataSources: [{ source: "ima_rajasthan", label: "IMA Rajasthan" }],
    isSampleData: false,
    hospital: null,
    capabilities: [],
    reviews: [],
    images: [],
    scores: {
      overall: 82,
      expertise: 80,
      trust: 84,
      transparency: 85,
      availability: 75,
    },
    isVerified: true,
    isStaleVerification: false,
    matchedCapabilities: [],
    evidenceQuotes: [],
    whyPicked: ["IMA Rajasthan verified (Kota Branch)"],
    rankPosition: 1,
    ...overrides,
  };
}

describe("LLM Doctor Data Verifier & Grounded Reranker", () => {
  beforeEach(() => {
    resetLlmVerifierCacheForTests();
    resetTriageAiCacheForTests();
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.ENABLE_LLM_RANKER = "true";
    delete process.env.LLM_RANKER_MODEL;
    delete process.env.GEMINI_TRIAGE_MODEL;
    delete process.env.LLM_FALLBACK_MODEL;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  });

  it("audits Supabase candidates via Gemini, drops unknown/excluded IDs, and hydrates complete original profiles", async () => {
    const d1 = makeRankedDoctor({
      id: "doc_off_fit",
      name: "Dr. Mismatch",
      bio: "General dental scaling only.",
      rankPosition: 1,
    });
    const d2 = makeRankedDoctor({
      id: "doc_strong",
      name: "Dr. Meena Ortho",
      clinicName: "Apex Joint Clinic",
      address: "42 Talwandi, Kota",
      phone: "+917442439988",
      rankPosition: 2,
    });

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const sentBody = String(init?.body || "");
      expect(sentBody).not.toContain("personalMobile");
      expect(sentBody).not.toContain("DoctorPrivateContact");

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      listSummary: "Reviewed 2 profiles for best knee care in Talwandi.",
                      selected: [
                        {
                          id: "doc_invented_999",
                          fitTier: "strong_match",
                          suitabilityReason: "Hallucinated doctor.",
                        },
                        {
                          id: "doc_strong",
                          fitTier: "strong_match",
                          suitabilityReason: "Best knee and ortho specialist at Apex Joint Clinic in Talwandi.",
                          verificationNote: null,
                        },
                      ],
                      excludedIds: ["doc_off_fit"],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const res = await verifyAndRankDoctorsWithLlm(
      {
        city: "Kota",
        locality: "Talwandi",
        primarySpecialty: "Orthopedics",
        secondarySpecialties: [],
        symptoms: ["knee pain"],
      },
      [d1, d2],
      { fetchImpl: mockFetch }
    );

    expect(res.llmMeta.usedLlm).toBe(true);
    expect(res.llmMeta.mode).toBe("llm_verified");
    expect(res.llmMeta.checkedCount).toBe(2);
    expect(res.llmMeta.returnedCount).toBe(1);
    expect(res.llmMeta.excludedCount).toBe(1);
    expect(res.llmMeta.listSummary).not.toContain("best"); // sanitized
    expect(res.doctors).toHaveLength(1);
    expect(res.doctors[0].id).toBe("doc_strong");
    expect(res.doctors[0].rankPosition).toBe(1);
    // Complete Supabase fields preserved verbatim
    expect(res.doctors[0].phone).toBe("+917442439988");
    expect(res.doctors[0].address).toBe("42 Talwandi, Kota");
    expect(res.doctors[0].llmVerification?.fitTier).toBe("strong_match");
    expect(res.doctors[0].llmVerification?.suitabilityReason).not.toContain("Best");

    // Second identical call hits 2-min TTL cache (fetch called only once)
    const resCached = await verifyAndRankDoctorsWithLlm(
      {
        city: "Kota",
        locality: "Talwandi",
        primarySpecialty: "Orthopedics",
        secondarySpecialties: [],
        symptoms: ["knee pain"],
      },
      [d1, d2],
      { fetchImpl: mockFetch }
    );
    expect(resCached.doctors[0].id).toBe("doc_strong");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("falls back cleanly to deterministic ranking when Gemini fails or key is missing", async () => {
    const d1 = makeRankedDoctor({ id: "doc_a", rankPosition: 1 });
    const failingFetch = vi.fn(async () => new Response("error", { status: 500 })) as unknown as typeof fetch;

    const failOut = await verifyAndRankDoctorsWithLlm(
      { city: "Kota", primarySpecialty: "Orthopedics", secondarySpecialties: [], symptoms: [] },
      [d1],
      { fetchImpl: failingFetch }
    );
    expect(failOut.llmMeta.usedLlm).toBe(false);
    expect(failOut.llmMeta.mode).toBe("deterministic_fallback");
    expect(failOut.doctors[0].id).toBe("doc_a");

    delete process.env.GEMINI_API_KEY;
    const noKeyOut = await verifyAndRankDoctorsWithLlm(
      { city: "Kota", primarySpecialty: "Orthopedics", secondarySpecialties: [], symptoms: [] },
      [d1],
      { fetchImpl: failingFetch }
    );
    expect(noKeyOut.llmMeta.mode).toBe("deterministic_fallback");
  });

  it("uses gemini-2.5-flash by default, retries fallback gemini-3-flash-preview on error, and enriches Stage 1 problemSummary", async () => {
    const urlsCalled: string[] = [];
    const triageFetch = vi.fn(async (url: RequestInfo | URL) => {
      urlsCalled.push(String(url));
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      specialtyKey: "neurology",
                      secondaryKeys: ["ophthalmology"],
                      keywords: ["migraine", "dizziness"],
                      problemSummary: "Evaluation for persistent migraine headaches and dizziness.",
                      confidence: 0.9,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const triage = await runClinicalTriage(
      {
        city: "Kota",
        bodyArea: "brain",
        symptoms: ["migraine"],
        freeText: "severe migraine and dizziness since 2 weeks",
        urgency: "few_days",
        careSetting: "any",
        priority: "overall",
      },
      { fetchImpl: triageFetch }
    );
    expect(urlsCalled[0]).toContain("models/gemini-2.5-flash:");
    expect(triage.usedAiNlu).toBe(true);
    expect(triage.aiModel).toBe("gemini-2.5-flash");
    expect(triage.problemSummary).toContain("migraine");

    const d1 = makeRankedDoctor({ id: "doc_fit", primarySpecialty: "Neurology", bio: "Treats migraine.", rankPosition: 1 });
    const retryUrls: string[] = [];
    const retryFetch = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      retryUrls.push(u);
      if (u.includes("gemini-2.5-flash")) {
        return new Response("busy", { status: 429 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      listSummary: "Reviewed 1 neurologist match.",
                      selected: [{ id: "doc_fit", fitTier: "strong_match", suitabilityReason: "Neurology specialist treating migraine." }],
                      excludedIds: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const out = await verifyAndRankDoctorsWithLlm(
      {
        city: "Kota",
        primarySpecialty: triage.primarySpecialty,
        secondarySpecialties: triage.secondarySpecialties,
        symptoms: ["migraine"],
        problemSummary: triage.problemSummary,
      },
      [d1],
      { fetchImpl: retryFetch }
    );
    expect(retryUrls[0]).toContain("gemini-2.5-flash");
    expect(retryUrls[1]).toContain("gemini-3-flash-preview");
    expect(out.llmMeta.usedLlm).toBe(true);
    expect(out.llmMeta.model).toBe("gemini-3-flash-preview");
  });
});
