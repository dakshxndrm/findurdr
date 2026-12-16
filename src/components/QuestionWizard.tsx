"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Baby,
  Bone,
  Brain,
  Building2,
  Check,
  Clock,
  Ear,
  Eye,
  HeartPulse,
  MapPin,
  Search,
  ShieldCheck,
  Smile,
  Sparkles,
  Stethoscope,
  UserCheck,
  Video,
} from "lucide-react";
import {
  BODY_AREAS,
  KOTA_LOCALITIES,
  type BodyAreaId,
  type CareSetting,
  type RankingCategory,
  type TriageInput,
  type UrgencyLevel,
} from "@/lib/clinical-triage";

interface QuestionWizardProps {
  onSubmit: (input: TriageInput) => void;
  onDraftChange?: (input: TriageInput) => void;
  loading: boolean;
  initialInput?: TriageInput | null;
}

const STEPS = [
  { id: 1, short: "Location" },
  { id: 2, short: "Concern" },
  { id: 3, short: "Urgency" },
  { id: 4, short: "Setting" },
  { id: 5, short: "Priority" },
] as const;

const QUICK_CITIES = ["Kota, Rajasthan", "Jaipur, Rajasthan", "Delhi NCR"] as const;

const AREA_ICONS: Record<BodyAreaId, React.ComponentType<{ className?: string }>> = {
  bones: Bone,
  heart: HeartPulse,
  skin: Sparkles,
  stomach: Activity,
  women: UserCheck,
  child: Baby,
  brain: Brain,
  eyes: Eye,
  ent: Ear,
  dental: Smile,
  mental: ShieldCheck,
  general: Stethoscope,
};

export const URGENCY_OPTIONS: Array<{
  id: UrgencyLevel;
  title: string;
  desc: string;
  badge: string;
}> = [
  {
    id: "urgent_today",
    title: "Need care today / Acute",
    desc: "Started suddenly or painful enough to see someone today",
    badge: "Open Today Boost",
  },
  {
    id: "few_days",
    title: "A few days to 2 weeks",
    desc: "Recent symptoms needing a proper specialist consultation",
    badge: "Balanced Match",
  },
  {
    id: "chronic",
    title: "Ongoing / Chronic (> 1 month)",
    desc: "Recurring or long-term issue looking for deep expertise",
    badge: "Expertise Boost",
  },
  {
    id: "routine",
    title: "Routine checkup / Second opinion",
    desc: "Preventive screening, follow-up, or reviewing test reports",
    badge: "Trust & Clarity",
  },
];

export const SETTING_OPTIONS: Array<{
  id: CareSetting;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "any",
    title: "Any Care Setting",
    desc: "Best verified specialists across clinics & hospitals",
    icon: Stethoscope,
  },
  {
    id: "clinic",
    title: "Private Clinic",
    desc: "Direct personal consultation & shorter queues",
    icon: UserCheck,
  },
  {
    id: "hospital",
    title: "Multi-Specialty Hospital",
    desc: "On-site diagnostics, imaging & surgical backup",
    icon: Building2,
  },
  {
    id: "telehealth",
    title: "Telehealth / Video",
    desc: "Doctors offering remote or online follow-up",
    icon: Video,
  },
];

export const PRIORITY_OPTIONS: Array<{
  id: RankingCategory;
  title: string;
  desc: string;
}> = [
  {
    id: "overall",
    title: "Balanced Best Overall Match",
    desc: "Combines treatment expertise, trust, availability, and verified profile depth",
  },
  {
    id: "expertise",
    title: "Specific Condition Expertise",
    desc: "Ranks doctors whose patient reviews specifically praise treating your issue",
  },
  {
    id: "trust",
    title: "Highest Patient Trust & Ratings",
    desc: "Uses review-volume-adjusted ratings and bedside manner feedback",
  },
  {
    id: "availability",
    title: "Available Today & Nearest Area",
    desc: "Prioritizes clinics open right now in or near your chosen locality",
  },
  {
    id: "transparency",
    title: "Most Verified & Transparent Profiles",
    desc: "Prioritizes confirmed degrees, official websites, OPD hours, and multi-source checks",
  },
];

export function QuestionWizard({
  onSubmit,
  onDraftChange,
  loading,
  initialInput,
}: QuestionWizardProps) {
  const prefersReducedMotion = useReducedMotion();
  const [step, setStep] = useState(1);
  const [city, setCity] = useState(initialInput?.city ?? "Kota, Rajasthan");
  const [locality, setLocality] = useState(initialInput?.locality ?? "Anywhere in Kota");
  const [bodyArea, setBodyArea] = useState<BodyAreaId>(initialInput?.bodyArea ?? "bones");
  const [symptoms, setSymptoms] = useState<string[]>(initialInput?.symptoms ?? []);
  const [freeText, setFreeText] = useState(initialInput?.freeText ?? "");
  const [urgency, setUrgency] = useState<UrgencyLevel>(initialInput?.urgency ?? "few_days");
  const [careSetting, setCareSetting] = useState<CareSetting>(initialInput?.careSetting ?? "any");
  const [priority, setPriority] = useState<RankingCategory>(initialInput?.priority ?? "overall");
  const [minRating, setMinRating] = useState<number | undefined>(initialInput?.minRating);
  const [verifiedWebsiteOnly, setVerifiedWebsiteOnly] = useState(
    initialInput?.verifiedWebsiteOnly ?? false
  );

  const selectedAreaConfig = BODY_AREAS.find((a) => a.id === bodyArea) ?? BODY_AREAS[0];
  const isKota = city.toLowerCase().includes("kota");

  useEffect(() => {
    onDraftChange?.({
      city: city.trim() || "Kota, Rajasthan",
      locality: isKota ? locality : undefined,
      bodyArea,
      symptoms,
      freeText: freeText.trim(),
      urgency,
      careSetting,
      priority,
      minRating,
      verifiedWebsiteOnly,
    });
  }, [
    city,
    locality,
    isKota,
    bodyArea,
    symptoms,
    freeText,
    urgency,
    careSetting,
    priority,
    minRating,
    verifiedWebsiteOnly,
    onDraftChange,
  ]);

  function toggleSymptom(sym: string) {
    setSymptoms((prev) =>
      prev.includes(sym) ? prev.filter((s) => s !== sym) : [...prev, sym]
    );
  }

  function handleBodyAreaSelect(id: BodyAreaId) {
    if (id !== bodyArea) {
      setBodyArea(id);
      setSymptoms([]);
    }
  }

  function handleSubmit() {
    onSubmit({
      city: city.trim() || "Kota, Rajasthan",
      locality: isKota ? locality : undefined,
      bodyArea,
      symptoms,
      freeText: freeText.trim(),
      urgency,
      careSetting,
      priority,
      minRating,
      verifiedWebsiteOnly,
    });
  }

  const transition = prefersReducedMotion ? { duration: 0 } : { duration: 0.14 };

  return (
    <section
      aria-label="5-step clinical navigation guide"
      className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white"
    >
      <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5 sm:px-6">
        <div className="flex items-center justify-between text-xs font-semibold text-[#475569]">
          <span className="tabular-nums uppercase tracking-wider">
            Guided Triage · Step {step} of 5
          </span>
          <span className="text-[#1D4ED8]">{STEPS[step - 1]?.short}</span>
        </div>

        <ol className="mt-2.5 grid grid-cols-5 gap-1.5">
          {STEPS.map((s) => {
            const isCurrent = s.id === step;
            const isDone = s.id < step;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => setStep(s.id)}
                  aria-current={isCurrent ? "step" : undefined}
                  className={`flex w-full flex-col items-start gap-1 rounded-lg px-2 py-1.5 text-left transition-colors ${
                    isCurrent
                      ? "bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#1D4ED8]/40"
                      : isDone
                        ? "text-[#1D4ED8] hover:bg-[#F1F5F9]"
                        : "text-[#475569] hover:bg-[#F1F5F9]"
                  }`}
                >
                  <span
                    className={`h-1 w-full rounded-full ${
                      isCurrent
                        ? "bg-[#1D4ED8]"
                        : isDone
                          ? "bg-[#4A7C6B]"
                          : "bg-[#E5E0D5]"
                    }`}
                  />
                  <span className="flex items-center gap-1 text-[11px] font-semibold">
                    {isDone && (
                      <Check className="h-3 w-3 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                    )}
                    <span className="truncate">
                      <span className="hidden sm:inline">{s.id}. </span>
                      {s.short}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      <div className="p-5 sm:p-6">
        <AnimatePresence mode="wait">
          {step === 1 && (
            <motion.div
              key="step1"
              initial={{ opacity: 0, x: prefersReducedMotion ? 0 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: prefersReducedMotion ? 0 : -10 }}
              transition={transition}
              className="space-y-5"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  Where are you looking for care?
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Kota is pre-indexed across 14 specialties with verified clinic addresses and OPD timings.
                </p>
              </div>

              <div>
                <label
                  htmlFor="wizard-city-input"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#475569]"
                >
                  City or Region
                </label>
                <div className="relative">
                  <MapPin
                    className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#1D4ED8]"
                    aria-hidden="true"
                  />
                  <input
                    id="wizard-city-input"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setStep(2);
                      }
                    }}
                    placeholder="Enter city (e.g., Kota, Rajasthan)"
                    className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-10 pr-4 text-sm font-medium text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
                  />
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-[#475569]">Quick select:</span>
                  {QUICK_CITIES.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCity(preset)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                        city.trim().toLowerCase() === preset.toLowerCase()
                          ? "bg-[#1D4ED8] text-white"
                          : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#E2E8F0]"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {isKota && (
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#475569]">
                    Preferred Locality in Kota
                  </p>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kota localities">
                    {KOTA_LOCALITIES.map((loc) => {
                      const active = locality === loc;
                      return (
                        <button
                          key={loc}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setLocality(loc)}
                          className={`min-h-[34px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                            active
                              ? "bg-[#1D4ED8] text-white"
                              : "border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
                          }`}
                        >
                          {loc}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </motion.div>
          )}

          {step === 2 && (
            <motion.div
              key="step2"
              initial={{ opacity: 0, x: prefersReducedMotion ? 0 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: prefersReducedMotion ? 0 : -10 }}
              transition={transition}
              className="space-y-5"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  What health concern or body area needs attention?
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Select a category and optional symptoms in English or Hinglish.
                </p>
              </div>

              <div
                className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
                role="radiogroup"
                aria-label="Body area or specialty concern"
              >
                {BODY_AREAS.map((area) => {
                  const Icon = AREA_ICONS[area.id];
                  const active = bodyArea === area.id;
                  return (
                    <button
                      key={area.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleBodyAreaSelect(area.id)}
                      className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? "border-[#1D4ED8] bg-[#EFF6FF] ring-1 ring-[#1D4ED8]"
                          : "border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <div
                        className={`mt-0.5 shrink-0 rounded-md p-1.5 ${
                          active ? "bg-[#1D4ED8] text-white" : "bg-[#F1F5F9] text-[#0F172A]"
                        }`}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#0F172A]">{area.label}</div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#475569]">
                          {area.subtitle}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#475569]">
                  Common symptoms in {selectedAreaConfig.label}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {selectedAreaConfig.commonSymptoms.map((sym) => {
                    const active = symptoms.includes(sym);
                    return (
                      <button
                        key={sym}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleSymptom(sym)}
                        className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                          active
                            ? "bg-[#1D4ED8] text-white"
                            : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#E2E8F0]"
                        }`}
                      >
                        {active && <Check className="h-3 w-3" aria-hidden="true" />}
                        {sym}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label
                  htmlFor="wizard-symptom-freetext"
                  className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#475569]"
                >
                  Describe in your own words (English or Hinglish)
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#475569]"
                    aria-hidden="true"
                  />
                  <input
                    id="wizard-symptom-freetext"
                    type="text"
                    value={freeText}
                    onChange={(e) => setFreeText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        setStep(3);
                      }
                    }}
                    placeholder='e.g. "ACL knee injury" or "ghutne me dard aur sujan"'
                    className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-10 pr-4 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
                  />
                </div>
              </div>
            </motion.div>
          )}

          {step === 3 && (
            <motion.div
              key="step3"
              initial={{ opacity: 0, x: prefersReducedMotion ? 0 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: prefersReducedMotion ? 0 : -10 }}
              transition={transition}
              className="space-y-4"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  How urgent is this visit?
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Prioritizes clinics open today for acute issues vs. deep condition expertise for chronic concerns.
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Visit urgency">
                {URGENCY_OPTIONS.map((opt) => {
                  const active = urgency === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setUrgency(opt.id)}
                      className={`flex flex-col justify-between rounded-lg border p-4 text-left transition-colors ${
                        active
                          ? "border-[#1D4ED8] bg-[#EFF6FF] ring-1 ring-[#1D4ED8]"
                          : "border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-[#0F172A]">{opt.title}</span>
                          <Clock
                            className={`h-4 w-4 shrink-0 ${active ? "text-[#1D4ED8]" : "text-[#475569]"}`}
                            aria-hidden="true"
                          />
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#475569]">{opt.desc}</p>
                      </div>
                      <span className="mt-3 inline-flex w-fit rounded border border-[#E2E8F0] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">
                        {opt.badge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}

          {step === 4 && (
            <motion.div
              key="step4"
              initial={{ opacity: 0, x: prefersReducedMotion ? 0 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: prefersReducedMotion ? 0 : -10 }}
              transition={transition}
              className="space-y-4"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  Where do you prefer to consult?
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Filter by clinic format, minimum rating, and official website verification.
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Care setting">
                {SETTING_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = careSetting === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setCareSetting(opt.id)}
                      className={`flex items-start gap-3 rounded-lg border p-3.5 text-left transition-colors ${
                        active
                          ? "border-[#1D4ED8] bg-[#EFF6FF] ring-1 ring-[#1D4ED8]"
                          : "border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <div
                        className={`rounded-md p-2 ${
                          active ? "bg-[#1D4ED8] text-white" : "bg-[#F1F5F9] text-[#0F172A]"
                        }`}
                      >
                        <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-[#0F172A]">{opt.title}</div>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">{opt.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-col gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 text-xs sm:flex-row sm:items-center sm:gap-6">
                <label className="flex min-h-[32px] cursor-pointer items-center gap-2 font-semibold text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={minRating === 4.5}
                    onChange={(e) => setMinRating(e.target.checked ? 4.5 : undefined)}
                    className="h-4 w-4 rounded border-[#E2E8F0] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                  />
                  Only 4.5★+ rated doctors
                </label>
                <label className="flex min-h-[32px] cursor-pointer items-center gap-2 font-semibold text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={verifiedWebsiteOnly}
                    onChange={(e) => setVerifiedWebsiteOnly(e.target.checked)}
                    className="h-4 w-4 rounded border-[#E2E8F0] text-[#1D4ED8] focus:ring-[#1D4ED8]"
                  />
                  Official clinic/hospital website required
                </label>
              </div>
            </motion.div>
          )}

          {step === 5 && (
            <motion.div
              key="step5"
              initial={{ opacity: 0, x: prefersReducedMotion ? 0 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: prefersReducedMotion ? 0 : -10 }}
              transition={transition}
              className="space-y-4"
            >
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  How should we rank your shortlist?
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  You can switch between any of the 5 ranking dimensions on the results screen.
                </p>
              </div>

              <div
                className="divide-y divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#E2E8F0]"
                role="radiogroup"
                aria-label="Ranking priority"
              >
                {PRIORITY_OPTIONS.map((opt) => {
                  const active = priority === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setPriority(opt.id)}
                      className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors ${
                        active ? "bg-[#EFF6FF]" : "bg-white hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <div>
                        <div className="text-sm font-bold text-[#0F172A]">{opt.title}</div>
                        <p className="mt-0.5 text-xs text-[#475569]">{opt.desc}</p>
                      </div>
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                          active
                            ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                            : "border-[#E2E8F0] bg-white"
                        }`}
                      >
                        {active && <Check className="h-3 w-3" aria-hidden="true" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Footer Controls */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            disabled={step === 1 || loading}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-[#475569] transition-colors hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back
          </button>

          <div className="flex items-center gap-2">
            {step >= 2 && step < 5 && (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading}
                className="hidden min-h-[42px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F1F5F9] sm:inline-flex disabled:opacity-60"
              >
                {loading ? "Matching..." : "Skip to Results"}
              </button>
            )}

            {step < 5 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(5, s + 1))}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-[#0F172A] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2F3532]"
              >
                Continue
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-6 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {loading ? "Matching Specialists..." : "Find Best Doctors"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
