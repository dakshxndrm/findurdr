"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Baby,
  Bone,
  Bookmark,
  Brain,
  ChevronDown,
  ChevronUp,
  Ear,
  Eye,
  HeartPulse,
  Info,
  List,
  Map as MapIcon,
  MapPin,
  PhoneCall,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Stethoscope,
  Thermometer,
  Utensils,
} from "lucide-react";
import {
  BODY_AREAS,
  KOTA_LOCALITIES,
  type BodyAreaId,
  type RankingCategory,
  type TriageInput,
  type TriageResult,
} from "@/lib/clinical-triage";
import type { LlmListMeta, RankedDoctor } from "@/lib/ranking";
import { BookVisitModal } from "@/components/BookVisitModal";
import { CityMap } from "@/components/CityMap";
import { CompareDrawer } from "@/components/CompareDrawer";
import { DoctorCard } from "@/components/DoctorCard";
import { DoctorProfileModal } from "@/components/DoctorProfileModal";
import { QuestionWizard } from "@/components/QuestionWizard";

const RANKING_TABS: Array<{ id: RankingCategory; label: string }> = [
  { id: "overall", label: "Overall Match" },
  { id: "expertise", label: "Treatment Expertise" },
  { id: "trust", label: "Patient Trust" },
  { id: "transparency", label: "Most Verified" },
  { id: "availability", label: "Available Today" },
];

const QUICK_CONCERNS: Array<{
  id: BodyAreaId;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "bones", label: "Bones & Knee", Icon: Bone },
  { id: "skin", label: "Skin & Hair", Icon: Sparkles },
  { id: "child", label: "Child Care", Icon: Baby },
  { id: "heart", label: "Heart & BP", Icon: HeartPulse },
  { id: "stomach", label: "Stomach", Icon: Utensils },
  { id: "women", label: "Women's Health", Icon: Activity },
  { id: "ent", label: "ENT & Sinus", Icon: Ear },
  { id: "eyes", label: "Eye Care", Icon: Eye },
  { id: "brain", label: "Brain & Nerves", Icon: Brain },
  { id: "general", label: "General Fever", Icon: Thermometer },
];

function DoctorListSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading matched doctors" className="space-y-4">
      {[1, 2, 3].map((i) => (
        <div
          key={i}
          className="animate-pulse rounded-2xl border border-[#E2E8F0] bg-white p-5"
        >
          <div className="flex items-start justify-between gap-4 pb-4">
            <div className="flex items-start gap-4">
              <div className="h-16 w-16 rounded-2xl bg-[#F1F5F9]" />
              <div className="space-y-2">
                <div className="h-4 w-52 rounded bg-[#E2E8F0]" />
                <div className="h-3 w-40 rounded bg-[#F1F5F9]" />
              </div>
            </div>
            <div className="h-12 w-20 rounded-xl bg-[#EFF6FF]" />
          </div>
          <div className="grid gap-3 rounded-xl bg-[#F8FAFC] p-4 sm:grid-cols-2">
            <div className="h-16 rounded-lg bg-white" />
            <div className="h-16 rounded-lg bg-white" />
          </div>
        </div>
      ))}
    </div>
  );
}

interface HomeDirectoryClientProps {
  initialDoctors: RankedDoctor[];
}

export function HomeDirectoryClient({ initialDoctors }: HomeDirectoryClientProps) {
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("Kota, Rajasthan");
  const [locality, setLocality] = useState("Anywhere in Kota");
  const [selectedConcern, setSelectedConcern] = useState<BodyAreaId | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);

  const [lastInput, setLastInput] = useState<TriageInput | null>(null);
  const [triage, setTriage] = useState<TriageResult | null>(null);
  const [doctors, setDoctors] = useState<RankedDoctor[]>(initialDoctors);
  const [lowDataWarning, setLowDataWarning] = useState(false);
  const [urgentFallbackNotice, setUrgentFallbackNotice] = useState<string | null>(null);
  const [disclaimer, setDisclaimer] = useState<string | null>(null);
  const [llmMeta, setLlmMeta] = useState<LlmListMeta | null>(null);
  const [activeCategory, setActiveCategory] = useState<RankingCategory>("overall");
  const [viewMode, setViewMode] = useState<"list" | "map">("list");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDoctor, setSelectedDoctor] = useState<RankedDoctor | null>(null);
  const [bookingDoctor, setBookingDoctor] = useState<RankedDoctor | null>(null);
  const [compareList, setCompareList] = useState<RankedDoctor[]>([]);
  const [savedList, setSavedList] = useState<RankedDoctor[]>([]);
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("findurdr_saved");
      if (raw) setSavedList(JSON.parse(raw));
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadDirectory = useCallback(async (cat: RankingCategory = "overall", loc = "Anywhere in Kota") => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        city: "Kota",
        specialty: "All",
        locality: loc,
        category: cat,
      });
      const resp = await fetch(`/api/rankings?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Unable to load Kota specialists");
      }
      setDoctors(data.doctors || []);
      setActiveCategory(cat);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load directory");
    } finally {
      setLoading(false);
    }
  }, []);

  function toggleCompare(doc: RankedDoctor) {
    setCompareList((prev) => {
      if (prev.some((d) => d.id === doc.id)) {
        return prev.filter((d) => d.id !== doc.id);
      }
      if (prev.length >= 3) return prev;
      return [...prev, doc];
    });
  }

  function toggleSave(doc: RankedDoctor) {
    setSavedList((prev) => {
      const next = prev.some((d) => d.id === doc.id)
        ? prev.filter((d) => d.id !== doc.id)
        : [...prev, doc];
      try {
        localStorage.setItem("findurdr_saved", JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }

  async function fetchRecommendations(
    input: TriageInput,
    sortBy: RankingCategory = input.priority
  ) {
    setLoading(true);
    setError(null);
    setShowSavedOnly(false);
    setGuideOpen(false);

    try {
      const resp = await fetch("/api/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, sortBy }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Failed to fetch recommendations");
      }
      setLastInput(input);
      setTriage(data.triage);
      setDoctors(data.doctors || []);
      setLowDataWarning(Boolean(data.lowDataWarning));
      setUrgentFallbackNotice(data.urgentFallbackNotice || null);
      setDisclaimer(data.disclaimer || null);
      setLlmMeta(data.llmMeta || null);
      setActiveCategory(sortBy);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  async function handleDirectSearch(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();

    if (/^(dr\.?\s+)/i.test(trimmed)) {
      setLoading(true);
      setError(null);
      setShowSavedOnly(false);
      setTriage(null);
      setLastInput(null);
      try {
        const params = new URLSearchParams({ q: trimmed, city, fetchWeb: "true" });
        const resp = await fetch(`/api/doctors/search?${params.toString()}`);
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || "Search failed");
        setDoctors(data.doctors || []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Search failed");
      } finally {
        setLoading(false);
      }
      return;
    }

    const input: TriageInput = {
      city: city.trim() || "Kota, Rajasthan",
      locality: city.toLowerCase().includes("kota") ? locality : undefined,
      bodyArea: selectedConcern ?? "general",
      symptoms: [],
      freeText: trimmed,
      urgency: "few_days",
      careSetting: "any",
      priority: activeCategory,
    };
    await fetchRecommendations(input, activeCategory);
  }

  function handleConcernTap(areaId: BodyAreaId) {
    setSelectedConcern(areaId);
    const area = BODY_AREAS.find((a) => a.id === areaId);
    const input: TriageInput = {
      city: city.trim() || "Kota, Rajasthan",
      locality: city.toLowerCase().includes("kota") ? locality : undefined,
      bodyArea: areaId,
      symptoms: [],
      freeText: query.trim() || area?.label || "",
      urgency: "few_days",
      careSetting: "any",
      priority: activeCategory,
    };
    void fetchRecommendations(input, activeCategory);
  }

  function handleCategorySwitch(cat: RankingCategory) {
    if (lastInput) {
      void fetchRecommendations(lastInput, cat);
    } else {
      void loadDirectory(cat, locality);
    }
  }

  function handleLocalityChange(newLoc: string) {
    setLocality(newLoc);
    if (lastInput) {
      void fetchRecommendations({ ...lastInput, locality: newLoc }, activeCategory);
    } else {
      void loadDirectory(activeCategory, newLoc);
    }
  }

  function handleResetAll() {
    setQuery("");
    setSelectedConcern(null);
    setTriage(null);
    setLastInput(null);
    setLowDataWarning(false);
    setUrgentFallbackNotice(null);
    setDisclaimer(null);
    setLlmMeta(null);
    setShowSavedOnly(false);
    setOpenOnly(false);
    setVerifiedOnly(false);
    setLocality("Anywhere in Kota");
    void loadDirectory("overall", "Anywhere in Kota");
  }

  const displayedDoctors = useMemo(() => {
    const base = showSavedOnly ? savedList : doctors;
    return base.filter((doc) => {
      if (openOnly && !doc.isOpenNow) return false;
      if (
        verifiedOnly &&
        !["NMC_VERIFIED", "IMA_VERIFIED", "SELF_CLAIMED", "HOSPITAL_LISTED"].includes(
          doc.verificationStatus || ""
        )
      ) {
        return false;
      }
      return true;
    });
  }, [doctors, savedList, showSavedOnly, openOnly, verifiedOnly]);

  const isKota = city.toLowerCase().includes("kota");

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 pb-28 sm:px-6 sm:py-8">
      {/* Daylight Hero Search Panel */}
      <section
        aria-label="Search doctors and symptoms"
        className="rounded-3xl border border-[#DBEAFE] bg-gradient-to-b from-[#EFF6FF] via-[#F8FAFF] to-white p-5 shadow-[0_8px_30px_-14px_rgba(29,78,216,0.12)] sm:p-7"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-4xl">
              Find the right doctor,{" "}
              <span className="text-[#1D4ED8]">book your visit cleanly.</span>
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#475569] sm:text-base">
              Inspect exact clinic addresses with direct Google Maps pins, see consultation fees or typical local ranges, schedule an appointment, and attach medical records privately.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((prev) => !prev)}
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl border border-[#BFDBFE] bg-white px-4 py-2 text-xs font-bold text-[#1D4ED8] shadow-xs transition-colors hover:bg-[#EFF6FF]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{guideOpen ? "Hide Symptom Guide" : "Not sure? 5-Question Guide"}</span>
              {guideOpen ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Elevated Search Capsule */}
        <form
          onSubmit={handleDirectSearch}
          className="mt-5 grid gap-2.5 rounded-2xl border border-[#CBD5E1] bg-white p-2 shadow-[0_10px_28px_-14px_rgba(15,23,42,0.12)] sm:grid-cols-12"
        >
          <div className="relative sm:col-span-6">
            <label htmlFor="home-symptom-search" className="sr-only">
              Describe symptoms, specialty, or doctor name
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              id="home-symptom-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder='Search symptom (e.g., knee pain), specialty, or "Dr. ..."'
              className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-10 pr-3 text-sm text-[#0F172A] placeholder:text-[#64748B] focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>

          <div className="relative sm:col-span-4">
            <label htmlFor="home-locality-select" className="sr-only">
              City or Kota Locality
            </label>
            <MapPin
              className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#1D4ED8]"
              aria-hidden="true"
            />
            {isKota ? (
              <select
                id="home-locality-select"
                value={locality}
                onChange={(e) => handleLocalityChange(e.target.value)}
                className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-10 pr-3 text-sm font-semibold text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
              >
                {KOTA_LOCALITIES.map((loc) => (
                  <option key={loc} value={loc}>
                    Kota · {loc}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="home-locality-select"
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-2.5 pl-10 pr-3 text-sm font-semibold text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
              />
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-bold text-white shadow-xs transition-colors hover:bg-[#1E40AF] disabled:opacity-60 sm:col-span-2"
          >
            <Stethoscope className="h-4 w-4" aria-hidden="true" />
            {loading ? "Searching..." : "Find Doctors"}
          </button>
        </form>

        {/* Visual Icon Specialty Chips */}
        <div
          className="mt-4 flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Browse by specialty concern"
        >
          {QUICK_CONCERNS.map(({ id, label, Icon }) => {
            const active = selectedConcern === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => handleConcernTap(id)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all ${
                  active
                    ? "border-[#1D4ED8] bg-[#1D4ED8] text-white shadow-xs"
                    : "border-[#E2E8F0] bg-white text-[#334155] hover:border-[#93C5FD] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? "text-white" : "text-[#1D4ED8]"}`} />
                {label}
              </button>
            );
          })}
          {(triage || selectedConcern || query) && (
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-[#475569] hover:bg-[#E2E8F0]/60 hover:text-[#0F172A]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset filters
            </button>
          )}
        </div>
      </section>

      {/* Optional Guided 5-Question Panel */}
      {guideOpen && (
        <QuestionWizard
          onSubmit={(input) => {
            setSelectedConcern(input.bodyArea);
            if (input.city) setCity(input.city);
            if (input.locality) setLocality(input.locality);
            void fetchRecommendations(input, input.priority);
          }}
          loading={loading}
          initialInput={lastInput}
        />
      )}

      {/* Deterministic Emergency Red-Flag Alert */}
      {triage?.emergencyAlert?.triggered && (
        <div
          role="alert"
          className="rounded-2xl border-2 border-[#DC2626] bg-[#FEF2F2] p-5"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-[#DC2626]" aria-hidden="true" />
            <div className="space-y-2.5">
              <h2 className="font-display text-lg font-extrabold text-[#7F1D1D]">
                {triage.emergencyAlert.title}
              </h2>
              <p className="text-sm leading-relaxed text-[#7F1D1D]">
                {triage.emergencyAlert.guidance}
              </p>
              <div className="flex flex-wrap gap-2 pt-0.5">
                {triage.emergencyAlert.helplines.map((h) => {
                  const num = h.match(/\d{3,5}/)?.[0];
                  return num ? (
                    <a
                      key={h}
                      href={`tel:${num}`}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#DC2626] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#B91C1C]"
                    >
                      <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                      {h}
                    </a>
                  ) : (
                    <span
                      key={h}
                      className="rounded-xl bg-[#DC2626] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      {h}
                    </span>
                  );
                })}
              </div>
              <div className="pt-0.5 text-xs text-[#7F1D1D]">
                <strong>Nearest Emergency Hospitals:</strong>{" "}
                {triage.emergencyAlert.emergencyHospitals.join(" · ")}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Matched Triage Banner */}
      {triage && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg bg-[#1D4ED8] px-2.5 py-0.5 text-xs font-bold text-white">
                Matched Specialty: {triage.primarySpecialty}
              </span>
              {triage.usedAiNlu && (
                <span className="rounded-lg border border-[#BFDBFE] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">
                  Symptom Matched
                </span>
              )}
              {llmMeta?.usedLlm && (
                <span className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#065F46]">
                  AI-Checked from Supabase ({llmMeta.returnedCount}/{llmMeta.checkedCount})
                </span>
              )}
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#334155] sm:text-sm">
              {llmMeta?.usedLlm && llmMeta.listSummary ? llmMeta.listSummary : triage.reasoning}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="shrink-0 rounded-xl border border-[#BFDBFE] bg-white px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] hover:bg-[#F8FAFC]"
          >
            Refine with 5 Questions
          </button>
        </div>
      )}

      {urgentFallbackNotice && (
        <div className="rounded-2xl border border-[#FCD34D] bg-[#FEF3C7] px-4 py-3 text-xs font-medium text-[#92400E]">
          {urgentFallbackNotice}
        </div>
      )}

      {lowDataWarning && (
        <div className="rounded-2xl border border-[#FCD34D] bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]">
          <strong>Limited coverage notice:</strong> Fewer than 3 verified specialists matched this exact filter. Try switching locality to &ldquo;Anywhere in Kota&rdquo;.
        </div>
      )}

      {/* Directory Controls Toolbar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-3 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Sort specialists" className="flex flex-wrap gap-1">
          {RANKING_TABS.map((tab) => {
            const active = activeCategory === tab.id && !showSavedOnly;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleCategorySwitch(tab.id)}
                className={`min-h-[36px] rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#1D4ED8] text-white shadow-xs"
                    : "text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#334155]">
            <input
              type="checkbox"
              checked={openOnly}
              onChange={(e) => setOpenOnly(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
            Open today
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-[#334155]">
            <input
              type="checkbox"
              checked={verifiedOnly}
              onChange={(e) => setVerifiedOnly(e.target.checked)}
              className="h-4 w-4 rounded border-[#CBD5E1] text-[#1D4ED8] focus:ring-[#1D4ED8]"
            />
            Verified only
          </label>

          {savedList.length > 0 && (
            <button
              type="button"
              aria-pressed={showSavedOnly}
              onClick={() => setShowSavedOnly((prev) => !prev)}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition-colors ${
                showSavedOnly
                  ? "border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
                  : "border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A]"
              }`}
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${showSavedOnly ? "fill-[#D97706] text-[#B45309]" : ""}`}
                aria-hidden="true"
              />
              Saved ({savedList.length})
            </button>
          )}

          <div className="inline-flex rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === "list"
                  ? "bg-white text-[#0F172A] shadow-xs"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
              List ({displayedDoctors.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode("map")}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === "map"
                  ? "bg-white text-[#0F172A] shadow-xs"
                  : "text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
              Map
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm font-medium text-[#DC2626]"
        >
          {error}
        </div>
      )}

      {/* Results Area */}
      {loading ? (
        <DoctorListSkeleton />
      ) : displayedDoctors.length === 0 ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center">
          <p className="font-display text-base font-bold text-[#0F172A]">
            No doctors matched your current filter.
          </p>
          <p className="mt-1 text-sm text-[#64748B]">
            Clear filters, widen locality to &ldquo;Anywhere in Kota&rdquo;, or{" "}
            <Link href="/search" className="font-semibold text-[#1D4ED8] underline">
              search public web sources by doctor name
            </Link>
            .
          </p>
          <button
            type="button"
            onClick={handleResetAll}
            className="mt-4 rounded-xl bg-[#1D4ED8] px-5 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
          >
            Show All Kota Specialists
          </button>
        </div>
      ) : viewMode === "map" ? (
        <CityMap
          doctors={displayedDoctors}
          onSelectDoctor={(doc) => setSelectedDoctor(doc)}
        />
      ) : (
        <div className="space-y-4">
          {displayedDoctors.map((doc) => (
            <DoctorCard
              key={doc.id}
              doctor={doc}
              activeCategory={activeCategory}
              onInspect={(d) => setSelectedDoctor(d)}
              onBook={(d) => setBookingDoctor(d)}
              isCompared={compareList.some((c) => c.id === doc.id)}
              isSaved={savedList.some((s) => s.id === doc.id)}
              onToggleCompare={toggleCompare}
              onToggleSave={toggleSave}
            />
          ))}
        </div>
      )}

      {disclaimer && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3 text-xs text-[#64748B]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
          <span>{disclaimer}</span>
        </div>
      )}

      <DoctorProfileModal
        doctor={selectedDoctor}
        onClose={() => setSelectedDoctor(null)}
        onBook={(d) => {
          setSelectedDoctor(null);
          setBookingDoctor(d);
        }}
      />

      <BookVisitModal
        doctor={bookingDoctor}
        onClose={() => setBookingDoctor(null)}
      />

      <CompareDrawer
        compareList={compareList}
        savedList={savedList}
        onInspectDoctor={(doc) => setSelectedDoctor(doc)}
        onRemoveCompare={(id) =>
          setCompareList((prev) => prev.filter((d) => d.id !== id))
        }
        onRemoveSaved={(id) =>
          setSavedList((prev) => {
            const next = prev.filter((d) => d.id !== id);
            try {
              localStorage.setItem("findurdr_saved", JSON.stringify(next));
            } catch {
              // ignore
            }
            return next;
          })
        }
        onClearCompare={() => setCompareList([])}
      />
    </div>
  );
}
