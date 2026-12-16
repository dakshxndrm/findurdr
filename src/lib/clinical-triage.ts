/**
 * Clinical Rule-First Hybrid Triage Engine (Section 9 & 10)
 * - 100% deterministic emergency red-flag detection (all 10 mandatory flags, English + Hinglish)
 * - Taxonomy-backed English + Hinglish symptom-to-specialty routing (never diagnoses)
 * - Optional Gemini Flash NLU constrained strictly to shared/taxonomy.json keys
 */

import { TAXONOMY, getSpecialtyLabel } from "./taxonomy";

export type BodyAreaId =
  | "bones"
  | "heart"
  | "skin"
  | "stomach"
  | "women"
  | "child"
  | "brain"
  | "eyes"
  | "ent"
  | "dental"
  | "mental"
  | "general";

export type UrgencyLevel = "urgent_today" | "few_days" | "chronic" | "routine";
export type CareSetting = "any" | "clinic" | "hospital" | "telehealth";
export type RankingCategory =
  | "overall"
  | "expertise"
  | "trust"
  | "transparency"
  | "availability";

export interface TriageInput {
  city: string;
  locality?: string;
  bodyArea: BodyAreaId;
  symptoms: string[];
  freeText?: string;
  urgency: UrgencyLevel;
  careSetting: CareSetting;
  priority: RankingCategory;
  minRating?: number;
  verifiedWebsiteOnly?: boolean;
}

export interface EmergencyAlert {
  triggered: boolean;
  severity: "critical" | "urgent";
  title: string;
  guidance: string;
  helplines: string[];
  emergencyHospitals: string[];
}

export interface TriageResult {
  primarySpecialty: string;
  primarySpecialtyKey: string;
  secondarySpecialties: string[];
  extractedKeywords: string[];
  confidence: number;
  needsFollowUp: boolean;
  emergencyAlert: EmergencyAlert | null;
  reasoning: string;
  usedAiNlu: boolean;
  problemSummary?: string;
  aiModel?: string | null;
}

export interface BodyAreaConfig {
  id: BodyAreaId;
  label: string;
  subtitle: string;
  primarySpecialtyKey: string;
  primarySpecialty: string;
  secondarySpecialties: string[];
  commonSymptoms: string[];
}

export const KOTA_LOCALITIES = [
  "Anywhere in Kota",
  "Talwandi",
  "Vigyan Nagar",
  "Dadabari",
  "Mahaveer Nagar",
  "Gumanpura",
  "Kunhari",
  "Aerodrome Circle",
  "Nayapura",
  "Rangbari",
  "Jawahar Nagar",
] as const;

export const CANONICAL_SPECIALTIES = Object.values(TAXONOMY.specialties).map((s) => s.label);

export const BODY_AREAS: BodyAreaConfig[] = [
  {
    id: "bones",
    label: "Bones, Joints & Back",
    subtitle: "Knee pain, fracture, slip disc, sports injury",
    primarySpecialtyKey: "orthopedics",
    primarySpecialty: "Orthopedics",
    secondarySpecialties: ["Physiotherapy", "Neurology", "General Physician"],
    commonSymptoms: ["Knee pain", "Back pain / Sciatica", "ACL / Sports injury", "Fracture / Swelling", "Neck stiffness"],
  },
  {
    id: "heart",
    label: "Heart & Blood Pressure",
    subtitle: "BP, chest discomfort, palpitations, ECG",
    primarySpecialtyKey: "cardiology",
    primarySpecialty: "Cardiology",
    secondarySpecialties: ["General Physician"],
    commonSymptoms: ["High BP / Cholesterol", "Mild chest tightness", "Palpitations", "Shortness of breath", "Routine heart checkup"],
  },
  {
    id: "skin",
    label: "Skin, Hair & Nails",
    subtitle: "Acne, hair fall, rashes, fungal infection",
    primarySpecialtyKey: "dermatology",
    primarySpecialty: "Dermatology",
    secondarySpecialties: ["General Physician"],
    commonSymptoms: ["Acne / Pimples", "Hair fall / Dandruff", "Skin rash / Eczema", "Fungal infection", "Pigmentation / Scars"],
  },
  {
    id: "stomach",
    label: "Stomach, Liver & Digestion",
    subtitle: "Acidity, gas, liver, stones, piles",
    primarySpecialtyKey: "gastroenterology",
    primarySpecialty: "Gastroenterology",
    secondarySpecialties: ["General Surgery", "General Physician"],
    commonSymptoms: ["Acidity / Gastric", "Stomach pain / IBS", "Gallbladder / Stone", "Jaundice / Liver", "Piles / Fissure"],
  },
  {
    id: "women",
    label: "Women's Health & Pregnancy",
    subtitle: "PCOS, periods, pregnancy, maternity",
    primarySpecialtyKey: "gynecology_obstetrics",
    primarySpecialty: "Gynecology & Obstetrics",
    secondarySpecialties: ["Endocrinology", "General Physician"],
    commonSymptoms: ["Pregnancy / Antenatal", "PCOS / Irregular periods", "Pelvic pain", "Hormonal imbalance", "Normal delivery consult"],
  },
  {
    id: "child",
    label: "Child & Newborn Care",
    subtitle: "Kids fever, cough, vaccination, growth",
    primarySpecialtyKey: "pediatrics",
    primarySpecialty: "Pediatrics",
    secondarySpecialties: ["General Physician"],
    commonSymptoms: ["Child fever / Cold", "Vaccination / Immunization", "Newborn care", "Child cough / Asthma", "Growth / Nutrition"],
  },
  {
    id: "brain",
    label: "Headache, Nerves & Vertigo",
    subtitle: "Migraine, chakkar, nerve tingling, seizures",
    primarySpecialtyKey: "neurology",
    primarySpecialty: "Neurology",
    secondarySpecialties: ["ENT", "General Physician"],
    commonSymptoms: ["Migraine / Severe headache", "Vertigo / Dizziness", "Nerve pain / Tingling", "Seizure / Epilepsy", "Memory / Tremors"],
  },
  {
    id: "eyes",
    label: "Eyes & Vision",
    subtitle: "Blurry vision, cataract, eye pain, LASIK",
    primarySpecialtyKey: "ophthalmology",
    primarySpecialty: "Ophthalmology",
    secondarySpecialties: ["General Physician"],
    commonSymptoms: ["Blurry vision / Glasses", "Cataract evaluation", "Eye redness / Infection", "LASIK consultation", "Diabetic eye check"],
  },
  {
    id: "ent",
    label: "Ear, Nose & Throat",
    subtitle: "Sinus, tonsils, ear pain, hearing",
    primarySpecialtyKey: "ent",
    primarySpecialty: "ENT",
    secondarySpecialties: ["General Physician"],
    commonSymptoms: ["Sinus / Blocked nose", "Ear pain / Wax", "Throat pain / Tonsils", "Hearing issue", "Vertigo / Balance"],
  },
  {
    id: "dental",
    label: "Teeth, Gums & Jaw",
    subtitle: "Toothache, root canal, wisdom tooth, braces",
    primarySpecialtyKey: "dentistry",
    primarySpecialty: "Dentistry",
    secondarySpecialties: [],
    commonSymptoms: ["Tooth pain / Cavity", "Root canal (RCT)", "Wisdom tooth pain", "Braces / Aligners", "Gum bleeding / Scaling"],
  },
  {
    id: "mental",
    label: "Stress, Anxiety & Sleep",
    subtitle: "Exam stress, anxiety, low mood, insomnia",
    primarySpecialtyKey: "psychiatry",
    primarySpecialty: "Psychiatry",
    secondarySpecialties: ["General Physician"],
    commonSymptoms: ["Anxiety / Panic", "Exam / Study stress", "Insomnia / Poor sleep", "Low mood / Depression", "Focus / Burnout"],
  },
  {
    id: "general",
    label: "Fever, Thyroid & General Health",
    subtitle: "Viral, dengue, typhoid, diabetes, checkup",
    primarySpecialtyKey: "general_medicine",
    primarySpecialty: "General Physician",
    secondarySpecialties: ["Endocrinology", "Gastroenterology"],
    commonSymptoms: ["Fever / Typhoid / Dengue", "Cold, cough & weakness", "Diabetes / Blood sugar", "Thyroid management", "Full body checkup"],
  },
];

// Configurable helpline numbers (verify before public launch)
export const EMERGENCY_HELPLINES = {
  medical: ["Ambulance / Medical Emergency: 108", "National Emergency: 112"],
  crisis: ["Tele-MANAS Mental Health Helpline: 14416", "National Emergency: 112"],
};

const CRITICAL_RED_FLAG_PATTERNS: Array<{
  pattern: RegExp;
  title: string;
  guidance: string;
  isCrisis?: boolean;
}> = [
  {
    pattern: /\b(crushing chest|chest pain.*(?:sweat\w*|pasina|arm|jaw|breath\w*)|heart attack|severe chest pain|seene me (?:tez )?dard)\b/i,
    title: "Urgent Cardiac Warning Signs",
    guidance: "Chest pain with sweating, arm/jaw pain, or breathlessness needs immediate emergency evaluation—not a routine clinic wait.",
  },
  {
    pattern: /\b(facial droop|slurred speech|one side weakness|ek taraf kamzori|paralysis|lakwa)\b/i,
    title: "Urgent Neurological Warning Signs",
    guidance: "Sudden one-sided weakness, facial droop, or slurred speech requires immediate emergency hospital evaluation.",
  },
  {
    pattern: /\b(unable to breathe|severe breathing|choking|saans nahi aa|saans lene me.*dikkat)\b/i,
    title: "Severe Breathing Difficulty",
    guidance: "Severe shortness of breath or choking requires immediate emergency medical attention.",
  },
  {
    pattern: /\b(heavy bleeding|severe bleeding|uncontrolled bleeding|zyada khoon|bahut khoon)\b/i,
    title: "Heavy Bleeding Emergency",
    guidance: "Uncontrolled or heavy bleeding requires urgent emergency care.",
  },
  {
    pattern: /\b(loss of consciousness|unconscious|behosh|fainted and not waking)\b/i,
    title: "Loss of Consciousness",
    guidance: "Someone who has lost consciousness needs immediate emergency care.",
  },
  {
    pattern: /\b(seizure|fits right now|mirgi ka daura)\b/i,
    title: "Active Seizure / Fits Warning",
    guidance: "Active or repeated seizures require immediate emergency evaluation.",
  },
  {
    pattern: /\b(poison|poisoning|zeher|overdose|chemical swallow)\b/i,
    title: "Suspected Poisoning / Overdose",
    guidance: "Suspected poisoning or overdose requires immediate hospital emergency intervention.",
  },
  {
    pattern: /\b(anaphylaxis|throat swelling|severe allergic reaction|chehra soojna.*saans)\b/i,
    title: "Severe Allergic Reaction",
    guidance: "Swelling of face/throat or severe allergic reaction requires immediate emergency care.",
  },
  {
    pattern: /\b(pregnancy bleeding|pregnant.*bleeding|garbhavastha me khoon|severe pregnancy pain)\b/i,
    title: "Urgent Obstetric Warning Signs",
    guidance: "Bleeding or severe pain during pregnancy requires immediate emergency maternity evaluation.",
  },
  {
    pattern: /\b(suicide|suicidal|self harm|kill myself|marne ka mann|jeene ka mann nahi)\b/i,
    title: "Immediate Crisis Support Available",
    guidance: "You are not alone. Please reach out to a trained crisis counselor or emergency service right away.",
    isCrisis: true,
  },
];

export function detectEmergencyRedFlags(text: string): EmergencyAlert | null {
  const clean = text.trim();
  if (!clean) return null;

  for (const rule of CRITICAL_RED_FLAG_PATTERNS) {
    if (rule.pattern.test(clean)) {
      return {
        triggered: true,
        severity: "critical",
        title: rule.title,
        guidance: rule.guidance,
        helplines: rule.isCrisis ? EMERGENCY_HELPLINES.crisis : EMERGENCY_HELPLINES.medical,
        emergencyHospitals: [
          "Kota Heart Institute (24x7 Cardiac ER, Talwandi)",
          "Sudha Hospital & Medical Research Centre (Talwandi)",
          "MBS Hospital Emergency Wing (Nayapura)",
          "New Medical College Hospital / NMCH (Rangbari)",
        ],
      };
    }
  }
  return null;
}

const TRIAGE_CACHE_TTL_MS = 2 * 60 * 1000;
const triageAiCache = new Map<string, { expiresAt: number; value: NonNullable<Awaited<ReturnType<typeof parseSymptomsWithGemini>>> }>();

export function resetTriageAiCacheForTests() {
  triageAiCache.clear();
}

async function parseSymptomsWithGemini(
  freeText: string,
  symptoms: string[] = [],
  fetchImpl?: typeof fetch
): Promise<{
  specialtyKey?: string;
  secondaryKeys?: string[];
  keywords?: string[];
  problemSummary?: string;
  confidence?: number;
  model?: string;
} | null> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const note = [freeText.trim(), symptoms.join(", ")].filter(Boolean).join(" | ").trim();
  if (!apiKey || !note) return null;
  if (process.env.NODE_ENV === "test" && !fetchImpl) return null;

  const cacheKey = note.toLowerCase().slice(0, 300);
  const cached = triageAiCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const allowedKeys = Object.keys(TAXONOMY.specialties);
  const prompt = [
    `Analyze the patient's symptom note (English or Hinglish) for doctor matching.`,
    `Choose primary specialtyKey and optional 0-2 secondaryKeys STRICTLY from: ${allowedKeys.join(", ")}.`,
    `Also summarize the clinical focus in 1 short sentence (problemSummary) without diagnosing diseases, plus 1-4 clinical keywords and confidence (0.0 to 1.0).`,
    `Respond ONLY with JSON: {"specialtyKey":"...","secondaryKeys":["..."],"keywords":["..."],"problemSummary":"...","confidence":0.88}`,
    `Patient note: "${note.slice(0, 400)}"`,
  ].join("\n");

  const primaryModel = process.env.GEMINI_TRIAGE_MODEL?.trim() || "gemini-2.5-flash";
  const fallbackModel = process.env.LLM_FALLBACK_MODEL?.trim() || "gemini-3-flash-preview";
  const modelsToTry = primaryModel === fallbackModel ? [primaryModel] : [primaryModel, fallbackModel];
  const doFetch = fetchImpl ?? fetch;

  for (const model of modelsToTry) {
    try {
      const resp = await doFetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.0 },
          }),
          signal: AbortSignal.timeout(4500),
        }
      );
      if (!resp.ok) continue;
      const data = await resp.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) continue;
      const parsed = JSON.parse(rawText);
      if (parsed?.specialtyKey && allowedKeys.includes(parsed.specialtyKey)) {
        const secKeys = Array.isArray(parsed.secondaryKeys)
          ? parsed.secondaryKeys.map(String).filter((k: string) => allowedKeys.includes(k) && k !== parsed.specialtyKey)
          : [];
        const result = {
          specialtyKey: String(parsed.specialtyKey),
          secondaryKeys: secKeys.slice(0, 2),
          keywords: Array.isArray(parsed.keywords) ? parsed.keywords.map(String).slice(0, 4) : [],
          problemSummary:
            typeof parsed.problemSummary === "string" && parsed.problemSummary.trim()
              ? parsed.problemSummary.trim().slice(0, 200)
              : undefined,
          confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.78,
          model,
        };
        triageAiCache.set(cacheKey, { expiresAt: Date.now() + TRIAGE_CACHE_TTL_MS, value: result });
        return result;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export async function runClinicalTriage(
  input: TriageInput,
  options: { fetchImpl?: typeof fetch } = {}
): Promise<TriageResult> {
  const area = BODY_AREAS.find((b) => b.id === input.bodyArea) ?? BODY_AREAS[BODY_AREAS.length - 1];
  const combinedText = [input.freeText ?? "", ...input.symptoms].join(" ").trim();
  const lower = combinedText.toLowerCase();

  // 1. Emergency check always runs on raw text first
  const emergencyAlert = detectEmergencyRedFlags(combinedText);

  // 2. Dictionary match from shared/taxonomy.json (conditions, procedures & specialty aliases)
  let primaryKey = area.primarySpecialtyKey;
  const secondaryKeys = new Set<string>();
  const matchedTags = new Set<string>();
  const specHitCounts: Record<string, number> = {};

  for (const [condKey, cond] of Object.entries(TAXONOMY.conditions)) {
    const terms = [cond.label.toLowerCase(), condKey.replace(/_/g, " "), ...cond.hinglish.map((h) => h.toLowerCase())];
    if (terms.some((t) => lower.includes(t))) {
      matchedTags.add(condKey);
      matchedTags.add(cond.label.toLowerCase());
      for (const s of cond.specialties) {
        specHitCounts[s] = (specHitCounts[s] || 0) + 1;
      }
    }
  }

  for (const [procKey, proc] of Object.entries(TAXONOMY.procedures)) {
    const terms = [proc.label.toLowerCase(), procKey.replace(/_/g, " "), ...proc.hinglish.map((h) => h.toLowerCase())];
    if (terms.some((t) => lower.includes(t))) {
      matchedTags.add(procKey);
      matchedTags.add(proc.label.toLowerCase());
      for (const s of proc.specialties) {
        specHitCounts[s] = (specHitCounts[s] || 0) + 1;
      }
    }
  }

  for (const [specKey, spec] of Object.entries(TAXONOMY.specialties)) {
    const aliases = [...spec.aliases_en, ...spec.aliases_hinglish, ...spec.aliases_hi].map((a) => a.toLowerCase());
    if (aliases.some((a) => lower.includes(a))) {
      specHitCounts[specKey] = (specHitCounts[specKey] || 0) + 1;
    }
  }

  // Raw symptom chip tokens for review capability matching
  for (const sym of input.symptoms) {
    sym
      .toLowerCase()
      .split(/[\s/,]+/)
      .filter((tok) => tok.length >= 3)
      .forEach((tok) => matchedTags.add(tok));
  }

  const sortedSpecs = Object.entries(specHitCounts).sort((a, b) => b[1] - a[1]);
  let confidence = 0.85;
  if (sortedSpecs.length > 0 && input.freeText && input.freeText.trim().length > 3) {
    const topSpec = sortedSpecs[0][0];
    if (topSpec !== primaryKey) {
      secondaryKeys.add(primaryKey);
      primaryKey = topSpec;
    }
    confidence = Math.min(0.95, 0.72 + sortedSpecs[0][1] * 0.08);
  }

  // 3. Stage 1 Gemini Decision: Problem & Clinical Intent analysis on descriptive notes (>= 6 chars)
  let usedAiNlu = false;
  let needsFollowUp = false;
  let problemSummary: string | undefined;
  let aiModel: string | null = null;
  if (input.freeText && input.freeText.trim().length >= 6) {
    const ai = await parseSymptomsWithGemini(input.freeText, input.symptoms, options.fetchImpl);
    if (ai?.specialtyKey) {
      usedAiNlu = true;
      aiModel = ai.model ?? null;
      problemSummary = ai.problemSummary;
      if ((ai.confidence ?? 0.7) < 0.6) {
        needsFollowUp = true;
      } else if (sortedSpecs.length === 0 || (ai.confidence ?? 0) >= 0.8) {
        if (ai.specialtyKey !== primaryKey) {
          secondaryKeys.add(primaryKey);
          primaryKey = ai.specialtyKey;
        }
        confidence = Math.max(confidence, ai.confidence ?? 0.78);
      }
      for (const sk of ai.secondaryKeys ?? []) {
        if (sk !== primaryKey) secondaryKeys.add(sk);
      }
      for (const kw of ai.keywords ?? []) {
        matchedTags.add(kw.toLowerCase());
      }
    }
  }

  for (const sLabel of area.secondarySpecialties) {
    const entry = Object.entries(TAXONOMY.specialties).find(([, v]) => v.label === sLabel);
    if (entry && entry[0] !== primaryKey) {
      secondaryKeys.add(entry[0]);
    }
  }
  secondaryKeys.delete(primaryKey);

  const primarySpecialty = getSpecialtyLabel(primaryKey);
  const secondarySpecialties = Array.from(secondaryKeys).map(getSpecialtyLabel);

  const urgencyNote =
    input.urgency === "urgent_today"
      ? "Filtering for clinics open today or offering same-day OPD."
      : input.urgency === "chronic"
        ? "Prioritizing verified specialists with deep review-backed experience."
        : "Matched across specialty verification, patient trust, and verified public details.";

  return {
    primarySpecialty,
    primarySpecialtyKey: primaryKey,
    secondarySpecialties,
    extractedKeywords: Array.from(matchedTags),
    confidence: Number(confidence.toFixed(2)),
    needsFollowUp,
    emergencyAlert,
    reasoning: problemSummary || `Matched specialty: ${primarySpecialty}${secondarySpecialties.length ? ` (related: ${secondarySpecialties.join(", ")})` : ""}. ${urgencyNote}`,
    usedAiNlu,
    problemSummary,
    aiModel,
  };
}
