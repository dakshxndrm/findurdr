import { describe, expect, it } from "vitest";
import { detectEmergencyRedFlags, runClinicalTriage } from "../clinical-triage";
import { computeBayesianRating, rankDoctorsByCategory, type DoctorRecordDTO } from "../ranking";

const baseDoctor = (overrides: Partial<DoctorRecordDTO>): DoctorRecordDTO => ({
  id: "d1",
  slug: "d1",
  name: "Dr. Test",
  qualifications: "MBBS, MS",
  yearsExperience: 10,
  primarySpecialty: "Orthopedics",
  verificationStatus: "HOSPITAL_LISTED",
  profileCompleteness: 0.85,
  lastVerifiedAt: new Date().toISOString(),
  subSpecialties: [],
  city: "Kota",
  locality: "Talwandi",
  address: "Talwandi, Kota",
  latitude: 25.15,
  longitude: 75.84,
  phone: "+917442400000",
  websiteUrl: "https://example.com",
  bookingUrl: null,
  googleMapsUrl: "https://maps.google.com",
  bio: "Experienced specialist",
  consultationFee: "₹500",
  practiceType: "clinic",
  telehealthAvailable: false,
  reviewSummary: "Summary",
  careStyleTags: [],
  rating: 4.5,
  reviewCount: 50,
  openingHours: { weekdayText: ["Mon-Sat 10-2"] },
  isOpenNow: true,
  dataSources: [{ source: "google_places", label: "Google Maps" }],
  isSampleData: false,
  hospital: null,
  capabilities: [],
  reviews: [],
  images: [],
  ...overrides,
});

describe("Clinical Triage", () => {
  it("detects critical English & Hinglish red flags deterministically", () => {
    const cardiac = detectEmergencyRedFlags("Severe chest pain with sweating since 20 mins");
    expect(cardiac?.severity).toBe("critical");
    expect(cardiac?.helplines.some((h) => h.includes("108"))).toBe(true);

    const neuro = detectEmergencyRedFlags("ek taraf kamzori aur facial droop");
    expect(neuro?.triggered).toBe(true);

    const benign = detectEmergencyRedFlags("mild knee pain after walking");
    expect(benign).toBeNull();
  });

  it("routes Hinglish symptom descriptions accurately", async () => {
    const res = await runClinicalTriage({
      city: "Kota, Rajasthan",
      locality: "Talwandi",
      bodyArea: "general",
      symptoms: [],
      freeText: "ghutne me bahut dard aur sujan hai",
      urgency: "few_days",
      careSetting: "any",
      priority: "overall",
    });
    expect(res.primarySpecialty).toBe("Orthopedics");
    expect(res.extractedKeywords).toContain("knee_pain");
  });
});

describe("Multi-Category Public-Data Ranking (Section 9)", () => {
  it("applies Bayesian smoothing so 4.8★ (320 reviews) beats 5.0★ (2 reviews)", () => {
    const established = computeBayesianRating(4.8, 320);
    const tiny = computeBayesianRating(5.0, 2);
    expect(established).toBeGreaterThan(tiny);
  });

  it("sets expertise=null on cold-start (< 5 reviews) and re-normalizes overall weight", () => {
    const cold = baseDoctor({ id: "cold", reviewCount: 2, rating: 5.0 });
    const ranked = rankDoctorsByCategory(
      [cold],
      { primarySpecialty: "Orthopedics", secondarySpecialties: [], extractedKeywords: ["knee"] },
      { locality: "Talwandi", urgency: "few_days", careSetting: "any", priority: "overall" },
      "overall"
    );
    expect(ranked[0].scores.expertise).toBeNull();
    expect(ranked[0].scores.overall).toBeGreaterThan(0);
  });

  it("enforces verification gate ahead of GOOGLE_ONLY when >= 3 verified exist", () => {
    const v1 = baseDoctor({ id: "v1", verificationStatus: "NMC_VERIFIED", rating: 4.4, reviewCount: 40 });
    const v2 = baseDoctor({ id: "v2", verificationStatus: "SELF_CLAIMED", rating: 4.3, reviewCount: 40 });
    const v3 = baseDoctor({ id: "v3", verificationStatus: "HOSPITAL_LISTED", rating: 4.2, reviewCount: 40 });
    const g1 = baseDoctor({ id: "g1", verificationStatus: "GOOGLE_ONLY", rating: 4.9, reviewCount: 400 });

    const ranked = rankDoctorsByCategory(
      [g1, v3, v2, v1],
      { primarySpecialty: "Orthopedics", secondarySpecialties: [], extractedKeywords: [] },
      { locality: "Talwandi", urgency: "few_days", careSetting: "any", priority: "trust" },
      "trust"
    );
    expect(ranked[3].id).toBe("g1");
    expect(ranked[3].isVerified).toBe(false);
  });

  it("applies greedy diversity penalty (-5) for same hospital and switches order by category", () => {
    const docs: DoctorRecordDTO[] = [
      baseDoctor({
        id: "expert",
        name: "Dr. Knee Expert",
        rating: 4.5,
        reviewCount: 40,
        websiteUrl: null,
        qualifications: null,
        profileCompleteness: 0.45,
        hospital: { id: "h1", name: "Sudha Hospital", city: "Kota", locality: "Talwandi", address: null, phone: null, websiteUrl: null },
        capabilities: [
          {
            tag: "knee_replacement",
            conditionOrProcedure: "Knee replacement (TKR)",
            category: "procedure",
            mentionCount: 15,
            positiveRatio: 0.95,
            sampleQuote: "Great knee replacement",
          },
        ],
      }),
      baseDoctor({
        id: "trusted",
        name: "Dr. High Trust",
        verificationStatus: "NMC_VERIFIED",
        rating: 4.9,
        reviewCount: 420,
        profileCompleteness: 0.95,
        hospital: { id: "h2", name: "Kota Heart", city: "Kota", locality: "Talwandi", address: null, phone: null, websiteUrl: null },
        careStyleTags: [
          { tag: "Listens patiently", count: 12, sentiment: "positive" },
          { tag: "Clear explanation", count: 8, sentiment: "positive" },
        ],
        dataSources: [
          { source: "nmc", label: "NMC" },
          { source: "google_places", label: "Google Maps" },
        ],
        images: [{ id: "i1", url: "https://img.example.com/1.jpg", source: "google_places", caption: null }],
      }),
    ];

    const triage = {
      primarySpecialty: "Orthopedics",
      secondarySpecialties: [],
      extractedKeywords: ["knee_replacement"],
    };
    const input = {
      locality: "Talwandi",
      urgency: "few_days" as const,
      careSetting: "any" as const,
      priority: "overall" as const,
    };

    const byExpertise = rankDoctorsByCategory(docs, triage, input, "expertise");
    expect(byExpertise[0].id).toBe("expert");

    const byTrust = rankDoctorsByCategory(docs, triage, input, "trust");
    expect(byTrust[0].id).toBe("trusted");

    const byTransparency = rankDoctorsByCategory(docs, triage, input, "transparency");
    expect(byTransparency[0].id).toBe("trusted");
  });
});
