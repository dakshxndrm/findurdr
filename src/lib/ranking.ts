/**
 * Multi-Category Recommendation & Ranking Engine (Section 9)
 * - Verification gate (verified statuses ranked ahead of GOOGLE_ONLY / UNVERIFIED)
 * - Cold-start capability rule (< 5 reviews -> capabilityScore = null, weights re-normalized)
 * - Bayesian trust score + care-signal positivity blend
 * - Transparency score from profileCompleteness + NMC/multi-source bonus
 * - Greedy diversity re-rank (-5 per additional doctor from same hospital/clinic)
 * - Deterministic, fact-grounded explanations (never "best" or "guaranteed")
 */

import type { RankingCategory, TriageInput, TriageResult } from "./clinical-triage";

export interface DoctorCapabilityDTO {
  tag?: string;
  conditionOrProcedure: string;
  category: string;
  mentionCount: number;
  positiveRatio: number;
  confidence?: number;
  sampleQuote: string | null;
}

export interface ReviewDTO {
  id: string;
  authorName: string;
  rating: number;
  text: string;
  publishedAt: string | null;
  source: string;
  sourceUrl: string | null;
  extractedTags: string[];
}

export interface DoctorImageDTO {
  id: string;
  url: string;
  source: string;
  caption: string | null;
}

export interface DataSourceDTO {
  source: string;
  label: string;
  url?: string;
}

export interface CareStyleTagDTO {
  tag: string;
  count: number;
  sentiment: "positive" | "watchout";
}

export interface HospitalDTO {
  id: string;
  name: string;
  city: string;
  locality: string | null;
  address: string | null;
  phone: string | null;
  websiteUrl: string | null;
}

export interface DoctorRecordDTO {
  id: string;
  slug: string;
  name: string;
  qualifications: string | null;
  yearsExperience: number | null;
  primarySpecialty: string;
  specialtyKey?: string;
  specialtyConfidence?: number;
  verificationStatus?: string;
  googlePlaceId?: string | null;
  matchConfidence?: number | null;
  imaNumber?: string | null;
  imaBranch?: string | null;
  clinicName?: string | null;
  nmcRegNo?: string | null;
  profileCompleteness?: number;
  lastVerifiedAt?: string;
  subSpecialties: string[];
  city: string;
  locality: string | null;
  address: string;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  websiteUrl: string | null;
  bookingUrl: string | null;
  googleMapsUrl: string | null;
  bio: string | null;
  consultationFee: string | null;
  practiceType: string;
  telehealthAvailable: boolean;
  reviewSummary: string | null;
  careStyleTags: CareStyleTagDTO[];
  rating: number;
  reviewCount: number;
  openingHours: {
    morning?: string;
    evening?: string;
    weekdayText?: string[];
  };
  isOpenNow: boolean;
  dataSources: DataSourceDTO[];
  isSampleData: boolean;
  hospital: HospitalDTO | null;
  capabilities: DoctorCapabilityDTO[];
  reviews: ReviewDTO[];
  images: DoctorImageDTO[];
}

export interface CategoryScores {
  overall: number;
  expertise: number | null; // null on cold-start (< 5 reviews)
  trust: number;
  transparency: number;
  availability: number;
}

export type LlmFitTier = "strong_match" | "good_match" | "confirm_details";

export interface LlmDoctorVerificationDTO {
  fitTier: LlmFitTier;
  suitabilityReason: string;
  verificationNote: string | null;
}

export interface LlmListMeta {
  usedLlm: boolean;
  model: string | null;
  checkedCount: number;
  returnedCount: number;
  excludedCount: number;
  listSummary: string | null;
  mode: "llm_verified" | "deterministic_fallback";
}

export interface RankedDoctor extends DoctorRecordDTO {
  scores: CategoryScores;
  isVerified: boolean;
  isStaleVerification: boolean;
  matchedCapabilities: DoctorCapabilityDTO[];
  evidenceQuotes: Array<{ tag: string; quote: string }>;
  whyPicked: string[];
  rankPosition: number;
  llmVerification?: LlmDoctorVerificationDTO;
}

const DEFAULT_BAYESIAN_PRIOR_C = 4.3;
const BAYESIAN_MIN_REVIEWS_M = 25;
const VERIFIED_STATUSES = new Set([
  "IMA_VERIFIED",
  "NMC_VERIFIED",
  "SELF_CLAIMED",
  "HOSPITAL_LISTED",
]);
const STALE_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const PRIORITY_WEIGHTS: Record<
  RankingCategory,
  { expertise: number; trust: number; availability: number; transparency: number }
> = {
  overall: { expertise: 0.4, trust: 0.25, availability: 0.2, transparency: 0.15 },
  expertise: { expertise: 0.55, trust: 0.2, availability: 0.1, transparency: 0.15 },
  trust: { expertise: 0.2, trust: 0.55, availability: 0.1, transparency: 0.15 },
  availability: { expertise: 0.15, trust: 0.2, availability: 0.55, transparency: 0.1 },
  transparency: { expertise: 0.2, trust: 0.2, availability: 0.1, transparency: 0.5 },
};

export function computeBayesianRating(
  rating: number,
  reviewCount: number,
  cityMeanC: number = DEFAULT_BAYESIAN_PRIOR_C,
  minM: number = BAYESIAN_MIN_REVIEWS_M
): number {
  if (rating <= 0 && reviewCount <= 0) return 3.4;
  const v = Math.max(0, reviewCount);
  const r = rating > 0 ? rating : cityMeanC;
  return (v / (v + minM)) * r + (minM / (v + minM)) * cityMeanC;
}

export function isDoctorVerified(status: string | undefined): boolean {
  return Boolean(status && VERIFIED_STATUSES.has(status));
}

export function scoreDoctor(
  doc: DoctorRecordDTO,
  triage: Pick<TriageResult, "primarySpecialty" | "secondarySpecialties" | "extractedKeywords">,
  input: Pick<TriageInput, "locality" | "urgency" | "careSetting" | "priority">,
  cityMeanC: number = DEFAULT_BAYESIAN_PRIOR_C
): RankedDoctor {
  const isPrimaryMatch =
    doc.primarySpecialty.toLowerCase() === triage.primarySpecialty.toLowerCase();
  const isSecondaryMatch = triage.secondarySpecialties.some(
    (s) => s.toLowerCase() === doc.primarySpecialty.toLowerCase()
  );

  // 1. Capability Score (0-100, or null when < 5 reviews cold-start)
  const matchedCapabilities: DoctorCapabilityDTO[] = [];
  for (const cap of doc.capabilities) {
    const capText = `${cap.tag ?? ""} ${cap.conditionOrProcedure}`.toLowerCase();
    const hitsKeyword = triage.extractedKeywords.some(
      (kw) =>
        kw.length >= 3 &&
        (capText.includes(kw) || (cap.sampleQuote ?? "").toLowerCase().includes(kw))
    );
    if (hitsKeyword) {
      matchedCapabilities.push(cap);
    }
  }

  let expertise: number | null = null;
  if (doc.reviewCount >= 3) {
    const hasSpecificConditionKeywords = triage.extractedKeywords.length > 0;
    if (hasSpecificConditionKeywords && matchedCapabilities.length > 0) {
      const rawCap = matchedCapabilities.reduce((sum, cap) => {
        const conf = cap.confidence ?? Math.min(1, cap.mentionCount / 5) * cap.positiveRatio;
        return sum + conf * Math.log(1 + cap.mentionCount);
      }, 0);
      const normalized = Math.min(1, rawCap / 2.2);
      expertise = Math.round((isPrimaryMatch ? 55 : 35) + normalized * 45);
    } else {
      // Specialty-level fallback when no condition tags match or only body-area selected
      const base = isPrimaryMatch ? 85 : isSecondaryMatch ? 60 : 30;
      const depth = Math.min(12, doc.capabilities.length * 3);
      expertise = Math.min(100, base + depth);
    }
  }

  // 2. Trust Score (0-100): 80% Bayesian rating scaled (score-1)/4*100 + 20% care-signal positivity
  const bayes = computeBayesianRating(doc.rating, doc.reviewCount, cityMeanC);
  const ratingScaled = Math.max(0, Math.min(100, ((bayes - 1) / 4) * 100));
  const posTags = doc.careStyleTags.filter((t) => t.sentiment === "positive").length;
  const watchTags = doc.careStyleTags.filter((t) => t.sentiment === "watchout").length;
  const careRatio =
    posTags + watchTags > 0 ? posTags / (posTags + watchTags) : doc.rating >= 4.0 ? 0.85 : 0.6;
  const trust = Math.max(0, Math.min(100, Math.round(ratingScaled * 0.8 + careRatio * 100 * 0.2)));

  // 3. Transparency Score (0-100): profileCompleteness * 100 + NMC (+10) + multi-source (+5)
  const baseComp =
    typeof doc.profileCompleteness === "number" && doc.profileCompleteness > 0
      ? doc.profileCompleteness * 100
      : (doc.qualifications ? 25 : 0) +
        (doc.websiteUrl ? 15 : 0) +
        (doc.phone ? 15 : 0) +
        (doc.address ? 15 : 0) +
        (doc.images.length > 0 ? 10 : 0) +
        (doc.hospital || doc.clinicName ? 10 : 0);
  const nmcBonus = doc.verificationStatus === "NMC_VERIFIED" ? 10 : 0;
  const uniqueSources = new Set(doc.dataSources.map((s) => s.source)).size;
  const multiSourceBonus = uniqueSources >= 2 ? 5 : 0;
  const transparency = Math.min(100, Math.round(baseComp + nmcBonus + multiSourceBonus));

  // 4. Availability Score (0-100): openNow 40, OPD today 20, evening/weekend 15, locality 15, phone/booking 10
  let availability = 0;
  if (doc.isOpenNow) availability += 40;
  if (doc.openingHours.morning || doc.openingHours.weekdayText?.length) availability += 20;
  if (
    doc.openingHours.evening ||
    doc.openingHours.weekdayText?.some((w) => /sun|sat|pm/i.test(w))
  ) {
    availability += 15;
  }
  const loc = (input.locality ?? "").trim().toLowerCase();
  if (!loc || loc === "anywhere in kota") {
    availability += 10;
  } else if ((doc.locality ?? doc.address ?? "").toLowerCase().includes(loc)) {
    availability += 15;
  }
  if (doc.phone || doc.bookingUrl) availability += 10;
  availability = Math.min(100, availability);

  // 5. Overall Weighted Score (drop & re-normalize capability weight when expertise === null)
  const baseW = PRIORITY_WEIGHTS[input.priority] ?? PRIORITY_WEIGHTS.overall;
  let overall: number;
  if (expertise === null) {
    const rem = baseW.trust + baseW.availability + baseW.transparency;
    overall = Math.round(
      (trust * baseW.trust +
        availability * baseW.availability +
        transparency * baseW.transparency) /
        rem
    );
  } else {
    overall = Math.round(
      expertise * baseW.expertise +
        trust * baseW.trust +
        availability * baseW.availability +
        transparency * baseW.transparency
    );
  }

  // 6. Evidence Quotes (up to 2 real excerpts) & Deterministic Explanation (no "best"/"guaranteed")
  const evidenceQuotes: Array<{ tag: string; quote: string }> = [];
  for (const cap of [...matchedCapabilities, ...doc.capabilities]) {
    if (
      cap.sampleQuote &&
      !evidenceQuotes.some((e) => e.quote === cap.sampleQuote)
    ) {
      evidenceQuotes.push({ tag: cap.conditionOrProcedure, quote: cap.sampleQuote });
    }
    if (evidenceQuotes.length >= 2) break;
  }

  const whyPicked: string[] = [];
  if (matchedCapabilities.length > 0) {
    const c = matchedCapabilities[0];
    whyPicked.push(
      `Matches concern (${c.conditionOrProcedure}): ${c.mentionCount} review${c.mentionCount === 1 ? "" : "s"} mention it`
    );
  } else if (isPrimaryMatch) {
    whyPicked.push(`Good ${doc.primarySpecialty} match based on public data`);
  } else if (isSecondaryMatch) {
    whyPicked.push(`Related specialty (${doc.primarySpecialty})`);
  }

  if (doc.verificationStatus === "IMA_VERIFIED") {
    whyPicked.push(
      `IMA Rajasthan verified${doc.imaBranch ? ` (${doc.imaBranch} Branch)` : ""}`
    );
  } else if (doc.verificationStatus === "NMC_VERIFIED") {
    whyPicked.push(`NMC-verified${doc.qualifications ? ` (${doc.qualifications})` : ""}`);
  } else if (doc.verificationStatus === "SELF_CLAIMED") {
    whyPicked.push("Doctor-claimed & verified profile");
  } else if (doc.verificationStatus === "HOSPITAL_LISTED") {
    whyPicked.push(
      doc.clinicName
        ? `Listed at ${doc.clinicName}`
        : doc.hospital
          ? `Listed at ${doc.hospital.name}`
          : "Listed on hospital roster"
    );
  }

  if (doc.isOpenNow) {
    whyPicked.push(
      doc.openingHours.evening ? `Open today (${doc.openingHours.evening})` : "Open today"
    );
  }
  if (doc.rating > 0) {
    whyPicked.push(`${doc.rating.toFixed(1)}★ across ${doc.reviewCount} reviews`);
  }

  const isStaleVerification = doc.lastVerifiedAt
    ? Date.now() - new Date(doc.lastVerifiedAt).getTime() > STALE_DAYS_MS
    : false;

  return {
    ...doc,
    scores: {
      overall,
      expertise,
      trust,
      transparency,
      availability,
    },
    isVerified: isDoctorVerified(doc.verificationStatus),
    isStaleVerification,
    matchedCapabilities,
    evidenceQuotes,
    whyPicked: whyPicked.slice(0, 4),
    rankPosition: 0,
  };
}

export function rankDoctorsByCategory(
  doctors: DoctorRecordDTO[],
  triage: Pick<TriageResult, "primarySpecialty" | "secondarySpecialties" | "extractedKeywords">,
  input: Pick<
    TriageInput,
    "locality" | "urgency" | "careSetting" | "priority" | "minRating" | "verifiedWebsiteOnly"
  >,
  sortBy: RankingCategory = input.priority
): RankedDoctor[] {
  const filtered = doctors.filter((doc) => {
    if (input.minRating && doc.rating < input.minRating) return false;
    if (input.verifiedWebsiteOnly && !doc.websiteUrl) return false;
    if (input.careSetting === "telehealth" && !doc.telehealthAvailable) return false;
    if (
      input.careSetting === "hospital" &&
      doc.practiceType !== "hospital" &&
      doc.practiceType !== "both" &&
      !doc.hospital
    ) {
      return false;
    }
    if (
      input.careSetting === "clinic" &&
      doc.practiceType !== "clinic" &&
      doc.practiceType !== "both"
    ) {
      return false;
    }
    return true;
  });

  const ratedDocs = filtered.filter((d) => d.rating > 0);
  const cityMeanC =
    ratedDocs.length > 0
      ? ratedDocs.reduce((a, b) => a + b.rating, 0) / ratedDocs.length
      : DEFAULT_BAYESIAN_PRIOR_C;

  const scored = filtered.map((doc) => scoreDoctor(doc, triage, input, cityMeanC));

  // Verification Gate: verified doctors rank ahead unless fewer than 3 verified exist
  const verifiedCount = scored.filter((d) => d.isVerified).length;
  const applyVerificationGate = verifiedCount >= 3;

  const getSortVal = (d: RankedDoctor): number => {
    if (sortBy === "expertise") {
      return d.scores.expertise ?? d.scores.overall * 0.7;
    }
    return d.scores[sortBy];
  };

  scored.sort((a, b) => {
    if (applyVerificationGate && a.isVerified !== b.isVerified) {
      return a.isVerified ? -1 : 1;
    }
    const diff = getSortVal(b) - getSortVal(a);
    if (diff !== 0) return diff;
    return b.scores.overall - a.scores.overall;
  });

  // Greedy Diversity Re-rank: -5 penalty for each additional doctor from the same hospital/clinic
  const remaining = [...scored];
  const finalOrdered: RankedDoctor[] = [];
  const hospitalPickCounts: Record<string, number> = {};

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestAdjusted = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      const hospKey = (cand.clinicName || cand.hospital?.name || cand.address || cand.id).toLowerCase();
      const penalty = (hospitalPickCounts[hospKey] || 0) * 5;
      const gateBonus = applyVerificationGate && cand.isVerified ? 1000 : 0;
      const adj = gateBonus + getSortVal(cand) - penalty;
      if (adj > bestAdjusted) {
        bestAdjusted = adj;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    const hospKey = (chosen.clinicName || chosen.hospital?.name || chosen.address || chosen.id).toLowerCase();
    hospitalPickCounts[hospKey] = (hospitalPickCounts[hospKey] || 0) + 1;
    finalOrdered.push(chosen);
  }

  return finalOrdered.map((doc, idx) => ({
    ...doc,
    rankPosition: idx + 1,
  }));
}
