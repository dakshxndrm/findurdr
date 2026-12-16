/**
 * LLM Doctor Data Verifier & Grounded Reranker
 * - Receives candidate doctors retrieved from Supabase PostgreSQL + deterministic pre-scores
 * - Inspects full public profile fields via a strict schema-validated Gemini prompt
 * - Filters out mismatched specialties/noisy profiles, ranks reliable matches first,
 *   and re-hydrates the complete original RankedDoctor objects from Supabase (zero fabrication).
 */

import crypto from "node:crypto";
import type { LlmFitTier, LlmListMeta, RankedDoctor } from "@/lib/ranking";

export interface LlmVerifierQueryContext {
  city: string;
  locality?: string;
  primarySpecialty: string;
  secondarySpecialties: string[];
  symptoms: string[];
  freeText?: string;
  problemSummary?: string;
  urgency?: string;
  careSetting?: string;
  priority?: string;
}

export interface LlmVerifyOptions {
  maxCandidates?: number;
  maxReturn?: number;
  fetchImpl?: typeof fetch;
}

export interface LlmVerifyOutput {
  doctors: RankedDoctor[];
  llmMeta: LlmListMeta;
}

interface RawLlmSelection {
  id?: unknown;
  fitTier?: unknown;
  suitabilityReason?: unknown;
  verificationNote?: unknown;
}

interface RawLlmPayload {
  listSummary?: unknown;
  selected?: unknown;
  excludedIds?: unknown;
}

const CACHE_TTL_MS = 2 * 60 * 1000;
const DEFAULT_MODEL = "gemini-2.5-flash";
const DEFAULT_FALLBACK_MODEL = "gemini-3-flash-preview";
const ALLOWED_TIERS = new Set<LlmFitTier>(["strong_match", "good_match", "confirm_details"]);

const responseCache = new Map<string, { expiresAt: number; payload: LlmVerifyOutput }>();

export function resetLlmVerifierCacheForTests() {
  responseCache.clear();
}

function sanitizeMedicalCopy(raw: string, maxLen = 220): string {
  const cleaned = raw
    .replace(/\b(best|top|#1|number\s*1|guaranteed|miracle|100%\s*cure)\b/gi, "well-matched")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trim()}…` : cleaned;
}

function serializeCandidateForPrompt(doc: RankedDoctor) {
  return {
    id: doc.id,
    name: doc.name,
    primarySpecialty: doc.primarySpecialty,
    qualifications: doc.qualifications,
    yearsExperience: doc.yearsExperience,
    clinicName: doc.clinicName,
    address: doc.address,
    locality: doc.locality,
    hasPublicPhone: Boolean(doc.phone),
    openingHours: doc.openingHours.weekdayText?.slice(0, 3) ?? (doc.openingHours.morning ? [doc.openingHours.morning] : []),
    consultationFee: doc.consultationFee,
    verificationStatus: doc.verificationStatus ?? "UNVERIFIED",
    profileCompleteness: doc.profileCompleteness ?? 0,
    subSpecialties: doc.subSpecialties.slice(0, 5),
    capabilities: doc.capabilities.slice(0, 5).map((c) => `${c.conditionOrProcedure} (${c.mentionCount})`),
    bio: doc.bio ? doc.bio.slice(0, 260) : null,
    rating: doc.rating,
    reviewCount: doc.reviewCount,
    baseScore: doc.scores.overall,
  };
}

function buildFallbackOutput(
  candidates: RankedDoctor[],
  checkedCount: number,
  maxReturn: number
): LlmVerifyOutput {
  const sliced = candidates.slice(0, maxReturn).map((d, idx) => ({
    ...d,
    rankPosition: idx + 1,
  }));
  return {
    doctors: sliced,
    llmMeta: {
      usedLlm: false,
      model: null,
      checkedCount,
      returnedCount: sliced.length,
      excludedCount: 0,
      listSummary: null,
      mode: "deterministic_fallback",
    },
  };
}

export async function verifyAndRankDoctorsWithLlm(
  ctx: LlmVerifierQueryContext,
  rankedCandidates: RankedDoctor[],
  options: LlmVerifyOptions = {}
): Promise<LlmVerifyOutput> {
  const maxCandidates = Math.max(1, Math.min(25, options.maxCandidates ?? 25));
  const maxReturn = Math.max(1, Math.min(25, options.maxReturn ?? 15));
  const pool = rankedCandidates.slice(0, maxCandidates);

  if (pool.length === 0) {
    return buildFallbackOutput([], 0, maxReturn);
  }

  const enabled = process.env.ENABLE_LLM_RANKER !== "false";
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const isCustomFetch = Boolean(options.fetchImpl);

  // Respect Ground Rule #10/#11: never call external API in tests unless explicitly injected, and degrade cleanly if no key
  if (!enabled || !apiKey || (process.env.NODE_ENV === "test" && !isCustomFetch)) {
    return buildFallbackOutput(pool, pool.length, maxReturn);
  }

  const primaryModel = process.env.LLM_RANKER_MODEL?.trim() || DEFAULT_MODEL;
  const fallbackModel = process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL;
  const modelsToTry = primaryModel === fallbackModel ? [primaryModel] : [primaryModel, fallbackModel];

  const cacheSig = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        city: ctx.city,
        locality: ctx.locality ?? "",
        primary: ctx.primarySpecialty,
        sec: ctx.secondarySpecialties,
        symptoms: [...ctx.symptoms].sort(),
        freeText: (ctx.freeText ?? "").trim().toLowerCase(),
        problemSummary: (ctx.problemSummary ?? "").trim().toLowerCase(),
        urgency: ctx.urgency ?? "",
        careSetting: ctx.careSetting ?? "",
        priority: ctx.priority ?? "",
        ids: pool.map((d) => d.id),
      })
    )
    .digest("hex");

  const cached = responseCache.get(cacheSig);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.payload;
  }

  const compactCandidates = pool.map(serializeCandidateForPrompt);
  const prompt = [
    `You are FindUrDr's Clinical Directory Auditor (Decision Model 2). Compare the patient's problem directly against each candidate doctor retrieved from Supabase PostgreSQL and decide which doctors fit best.`,
    `STRICT RULES:`,
    `1. ONLY select doctor IDs present in the CANDIDATES JSON array below. Never invent doctors, phones, addresses, fees, or qualifications.`,
    `2. NEVER diagnose diseases or use hype words like "best", "top", or "guaranteed".`,
    `3. Check each candidate's specialty, qualifications, subSpecialties, bio, capabilities, clinicName, address, locality, phone, and openingHours to judge suitability for this specific problem.`,
    `4. Put off-fit doctors (wrong specialty or conflicting bio) in excludedIds. Rank doctors whose qualifications/bio/capabilities align with the problem and have verified clinic details ahead of sparse profiles.`,
    `5. For each selected doctor, choose fitTier from ["strong_match","good_match","confirm_details"] and write a 1-sentence suitabilityReason explaining WHY this doctor fits the patient's problem using ONLY facts from their JSON record.`,
    `6. Include a short verificationNote ONLY if clinic phone or OPD hours are missing (e.g. "Confirm OPD timings by calling the clinic before visiting.").`,
    `7. Return up to ${maxReturn} selected entries in priority order.`,
    ``,
    `PATIENT REQUEST: ${JSON.stringify({
      city: ctx.city,
      preferredLocality: ctx.locality || "Anywhere",
      targetSpecialty: ctx.primarySpecialty,
      relatedSpecialties: ctx.secondarySpecialties,
      symptoms: ctx.symptoms,
      patientNote: (ctx.freeText || "").slice(0, 260),
      clinicalFocus: (ctx.problemSummary || "").slice(0, 220) || null,
      urgency: ctx.urgency || "few_days",
      careSetting: ctx.careSetting || "any",
      sortPriority: ctx.priority || "overall",
    })}`,
    ``,
    `CANDIDATES FROM SUPABASE (${compactCandidates.length}):`,
    JSON.stringify(compactCandidates),
    ``,
    `Respond ONLY with valid JSON matching:`,
    `{"listSummary":"1-2 sentence summary","selected":[{"id":"...","fitTier":"strong_match","suitabilityReason":"...","verificationNote":null}],"excludedIds":["..."]}`,
  ].join("\n");

  const doFetch = options.fetchImpl ?? fetch;

  let parsed: RawLlmPayload | null = null;
  let usedModel: string | null = null;

  for (const model of modelsToTry) {
    try {
      const resp = await doFetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.0,
            },
          }),
          signal: AbortSignal.timeout(5500),
        }
      );

      if (!resp.ok) continue;
      const rawBody = await resp.json();
      const rawText = rawBody?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (typeof rawText !== "string" || !rawText.trim()) continue;
      const candidateJson = JSON.parse(rawText) as RawLlmPayload;
      if (candidateJson && Array.isArray(candidateJson.selected)) {
        parsed = candidateJson;
        usedModel = model;
        break;
      }
    } catch {
      continue;
    }
  }

  if (!parsed || !usedModel) {
    return buildFallbackOutput(pool, pool.length, maxReturn);
  }

  try {

    const byId = new Map(pool.map((doc) => [doc.id, doc]));
    const excludedSet = new Set(
      Array.isArray(parsed.excludedIds)
        ? parsed.excludedIds.map(String).filter((id) => byId.has(id))
        : []
    );

    const curated: RankedDoctor[] = [];
    const seenIds = new Set<string>();

    for (const item of parsed.selected as RawLlmSelection[]) {
      const id = typeof item?.id === "string" ? item.id.trim() : "";
      if (!id || seenIds.has(id) || excludedSet.has(id)) continue;
      const original = byId.get(id);
      if (!original) continue; // Reject hallucinated IDs

      const rawTier = typeof item.fitTier === "string" ? item.fitTier.trim() : "good_match";
      const fitTier: LlmFitTier = ALLOWED_TIERS.has(rawTier as LlmFitTier)
        ? (rawTier as LlmFitTier)
        : original.phone && original.address
          ? "good_match"
          : "confirm_details";

      const reason =
        typeof item.suitabilityReason === "string" && item.suitabilityReason.trim()
          ? sanitizeMedicalCopy(item.suitabilityReason, 220)
          : `${original.primarySpecialty} specialist retrieved from verified Supabase directory.`;

      const vNote =
        typeof item.verificationNote === "string" && item.verificationNote.trim()
          ? sanitizeMedicalCopy(item.verificationNote, 140)
          : !original.phone || !original.openingHours.weekdayText?.length
            ? "Confirm OPD timings and fee directly before visiting."
            : null;

      seenIds.add(id);
      curated.push({
        ...original,
        rankPosition: curated.length + 1,
        whyPicked: [reason, ...original.whyPicked.filter((w) => w !== reason)].slice(0, 4),
        llmVerification: {
          fitTier,
          suitabilityReason: reason,
          verificationNote: vNote,
        },
      });
      if (curated.length >= maxReturn) break;
    }

    if (curated.length === 0) {
      return buildFallbackOutput(pool, pool.length, maxReturn);
    }

    const listSummary =
      typeof parsed.listSummary === "string" && parsed.listSummary.trim()
        ? sanitizeMedicalCopy(parsed.listSummary, 320)
        : `Reviewed ${pool.length} profiles from Supabase for ${ctx.primarySpecialty} in ${ctx.city}.`;

    const result: LlmVerifyOutput = {
      doctors: curated,
      llmMeta: {
        usedLlm: true,
        model: usedModel,
        checkedCount: pool.length,
        returnedCount: curated.length,
        excludedCount: excludedSet.size,
        listSummary,
        mode: "llm_verified",
      },
    };

    responseCache.set(cacheSig, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      payload: result,
    });
    return result;
  } catch {
    return buildFallbackOutput(pool, pool.length, maxReturn);
  }
}
