"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Bookmark,
  Columns2,
  LayoutList,
  MapPin,
  RotateCcw,
  Search,
  ShieldCheck,
  Star,
  Table2,
} from "lucide-react";
import {
  CANONICAL_SPECIALTIES,
  KOTA_LOCALITIES,
  type RankingCategory,
} from "@/lib/clinical-triage";
import type { RankedDoctor } from "@/lib/ranking";
import { formatDoctorLocation } from "@/lib/doctor-display";
import { BookVisitModal } from "@/components/BookVisitModal";
import { DoctorCard } from "@/components/DoctorCard";
import { DoctorProfileModal } from "@/components/DoctorProfileModal";
import { CompareDrawer } from "@/components/CompareDrawer";

const CATEGORY_TABS: Array<{
  id: RankingCategory;
  label: string;
  desc: string;
}> = [
  {
    id: "overall",
    label: "Overall Score",
    desc: "Balanced blend across expertise, trust, verification, and availability",
  },
  {
    id: "trust",
    label: "Patient Trust",
    desc: "Bayesian-smoothed ratings + patient care-style sentiment",
  },
  {
    id: "expertise",
    label: "Review Expertise",
    desc: "Depth of treated conditions & procedures extracted from public reviews",
  },
  {
    id: "transparency",
    label: "Most Verified",
    desc: "Confirmed degrees, official websites, photos, OPD hours & multi-source links",
  },
  {
    id: "availability",
    label: "Availability & Access",
    desc: "Open today status, locality proximity, and direct booking or phone contact",
  },
];

function formatVerificationLabel(status: string | undefined): string {
  switch (status) {
    case "NMC_VERIFIED":
      return "NMC Verified";
    case "IMA_VERIFIED":
      return "IMA Verified";
    case "SELF_CLAIMED":
      return "Doctor Claimed";
    case "HOSPITAL_LISTED":
      return "Hospital Listed";
    default:
      return "Public Listing";
  }
}

interface RankingsClientProps {
  initialDoctors: RankedDoctor[];
  initialCity?: string;
  initialSpecialty?: string;
}

export function RankingsClient({
  initialDoctors,
  initialCity = "Kota",
  initialSpecialty = "All",
}: RankingsClientProps) {
  const [city, setCity] = useState(initialCity);
  const [specialty, setSpecialty] = useState(initialSpecialty);
  const [locality, setLocality] = useState("Anywhere in Kota");
  const [category, setCategory] = useState<RankingCategory>("overall");
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [doctors, setDoctors] = useState<RankedDoctor[]>(initialDoctors);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDoctor, setSelectedDoctor] = useState<RankedDoctor | null>(null);
  const [bookingDoctor, setBookingDoctor] = useState<RankedDoctor | null>(null);
  const [compareList, setCompareList] = useState<RankedDoctor[]>([]);
  const [savedList, setSavedList] = useState<RankedDoctor[]>([]);
  const isFirstRender = useRef(true);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("findurdr_saved");
      if (raw) setSavedList(JSON.parse(raw));
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadRankings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        city: city.trim() || "Kota",
        specialty,
        locality,
        category,
      });
      const resp = await fetch(`/api/rankings?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Unable to load rankings");
      }
      setDoctors(data.doctors || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load rankings");
    } finally {
      setLoading(false);
    }
  }, [city, specialty, locality, category]);

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false;
      if (initialDoctors.length > 0) return;
    }
    void loadRankings();
  }, [loadRankings, initialDoctors.length]);

  const filteredDoctors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return doctors;
    return doctors.filter((doc) => {
      const hay = [
        doc.name,
        doc.primarySpecialty,
        doc.qualifications,
        doc.hospital?.name,
        doc.locality,
        doc.address,
        ...doc.capabilities.map((c) => c.conditionOrProcedure),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [doctors, searchQuery]);

  const metrics = useMemo(() => {
    const verifiedCount = filteredDoctors.filter((d) =>
      ["NMC_VERIFIED", "IMA_VERIFIED", "SELF_CLAIMED", "HOSPITAL_LISTED"].includes(
        d.verificationStatus || ""
      )
    ).length;
    const openCount = filteredDoctors.filter((d) => d.isOpenNow).length;
    const withEvidenceCount = filteredDoctors.filter(
      (d) => d.scores.expertise !== null && d.capabilities.length > 0
    ).length;
    return {
      total: filteredDoctors.length,
      verifiedCount,
      openCount,
      withEvidenceCount,
    };
  }, [filteredDoctors]);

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

  function resetFilters() {
    setCity("Kota");
    setSpecialty("All");
    setLocality("Anywhere in Kota");
    setCategory("overall");
    setSearchQuery("");
  }

  const activeDesc = CATEGORY_TABS.find((t) => t.id === category)?.desc;
  const hasCustomFilters =
    city.trim().toLowerCase() !== "kota" ||
    specialty !== "All" ||
    locality !== "Anywhere in Kota" ||
    searchQuery.trim() !== "";

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-7 pb-28 sm:px-6 sm:py-9">
      {/* Header */}
      <div className="flex flex-col gap-3 border-b border-[#E2E8F0] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-3xl">
            Doctor Rankings &amp; Verification Leaderboards
          </h1>
          <p className="mt-1 text-sm text-[#475569]">{activeDesc}</p>
        </div>
        <Link
          href="/"
          className="inline-flex min-h-[38px] items-center rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
        >
          Back to Search &amp; Symptoms →
        </Link>
      </div>

      {/* Filter Toolbar */}
      <div className="grid gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label
            htmlFor="rankings-search"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#475569]"
          >
            Search Doctor or Hospital
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#475569]"
              aria-hidden="true"
            />
            <input
              id="rankings-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Name, hospital, treatment..."
              className="min-h-[40px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="rankings-city"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#475569]"
          >
            City
          </label>
          <div className="relative">
            <MapPin
              className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#1D4ED8]"
              aria-hidden="true"
            />
            <input
              id="rankings-city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="min-h-[40px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] py-1.5 pl-9 pr-3 text-sm font-medium text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="rankings-specialty"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#475569]"
          >
            Specialty
          </label>
          <select
            id="rankings-specialty"
            value={specialty}
            onChange={(e) => setSpecialty(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-medium text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
          >
            <option value="All">All Specialties</option>
            {CANONICAL_SPECIALTIES.map((spec) => (
              <option key={spec} value={spec}>
                {spec}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="rankings-locality"
            className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#475569]"
          >
            Kota Locality Boost
          </label>
          <select
            id="rankings-locality"
            value={locality}
            onChange={(e) => setLocality(e.target.value)}
            className="min-h-[40px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-sm font-medium text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
          >
            {KOTA_LOCALITIES.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Category Switcher + View Mode */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="tablist" aria-label="Leaderboard category" className="flex flex-wrap gap-1.5">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(tab.id)}
                className={`min-h-[38px] rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-[#1D4ED8] text-white"
                    : "border border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasCustomFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
          )}

          <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === "table"
                  ? "bg-[#1D4ED8] text-white"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                viewMode === "cards"
                  ? "bg-[#1D4ED8] text-white"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" aria-hidden="true" />
              Clinic Slips
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm font-medium text-[#DC2626]"
        >
          {error}
        </div>
      )}

      {/* Live Summary Metrics Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Ranked Profiles
          </div>
          <div className="font-display tabular-nums mt-0.5 text-xl font-extrabold text-[#0F172A]">
            {metrics.total}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Verified / Listed
          </div>
          <div className="font-display tabular-nums mt-0.5 text-xl font-extrabold text-[#1D4ED8]">
            {metrics.verifiedCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Open Today
          </div>
          <div className="font-display tabular-nums mt-0.5 text-xl font-extrabold text-[#1D4ED8]">
            {metrics.openCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-3">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#475569]">
            Review Evidence
          </div>
          <div className="font-display tabular-nums mt-0.5 text-xl font-extrabold text-[#B45309]">
            {metrics.withEvidenceCount}
          </div>
        </div>
      </div>

      {loading ? (
        <div role="status" aria-busy="true" className="rounded-xl border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#475569]">
          Updating leaderboard rankings...
        </div>
      ) : filteredDoctors.length === 0 ? (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-10 text-center">
          <p className="font-display text-base font-bold text-[#0F172A]">
            No doctors matched {specialty === "All" ? "your filters" : specialty} in {city}.
          </p>
          <p className="mt-1 text-sm text-[#475569]">
            Reset filters or search by symptom on the home page.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2.5">
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
            >
              Reset All Filters
            </button>
            <Link
              href="/"
              className="rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
            >
              Go to Symptom Search
            </Link>
          </div>
        </div>
      ) : viewMode === "table" ? (
        <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-bold uppercase tracking-wider text-[#475569]">
                  <th className="py-3 pl-4 pr-2">Rank</th>
                  <th className="px-3 py-3">Doctor &amp; Specialty</th>
                  <th className="px-3 py-3">Clinic / Locality</th>
                  <th className="px-3 py-3">Rating</th>
                  <th className="px-3 py-3">Verified Capabilities</th>
                  <th className="px-3 py-3 text-right">Score</th>
                  <th className="py-3 pl-3 pr-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredDoctors.map((doc) => {
                  const activeScore =
                    category === "expertise"
                      ? (doc.scores.expertise ?? "N/A")
                      : doc.scores[category];
                  const isCompared = compareList.some((c) => c.id === doc.id);
                  const isSaved = savedList.some((s) => s.id === doc.id);
                  return (
                    <tr
                      key={doc.id}
                      className="transition-colors hover:bg-[#F8FAFC]"
                    >
                      <td className="tabular-nums py-3.5 pl-4 pr-2 font-extrabold text-[#0F172A]">
                        #{String(doc.rankPosition).padStart(2, "0")}
                      </td>
                      <td className="px-3 py-3.5">
                        <button
                          type="button"
                          onClick={() => setSelectedDoctor(doc)}
                          className="font-display text-left text-sm font-bold text-[#0F172A] hover:text-[#1D4ED8] hover:underline"
                        >
                          {doc.name}
                        </button>
                        <div className="mt-0.5 text-xs font-medium text-[#1D4ED8]">
                          {doc.primarySpecialty}
                          {doc.qualifications ? ` · ${doc.qualifications}` : ""}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {doc.verificationStatus &&
                                doc.verificationStatus !== "UNVERIFIED" && (
                                  <span className="inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FEF3C7] px-1.5 py-0.5 text-[11px] font-semibold text-[#92400E]">
                                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                                    {formatVerificationLabel(doc.verificationStatus)}
                                  </span>
                                )}
                              {doc.isOpenNow && (
                                <span className="rounded border border-[#BFDBFE] bg-[#EFF6FF] px-1.5 py-0.5 text-[11px] font-semibold text-[#1D4ED8]">
                                  Open Today
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="max-w-[240px] px-3 py-3.5 text-[#475569]">
                            {(() => {
                              const loc = formatDoctorLocation(doc);
                              return (
                                <>
                                  <div className="font-semibold text-[#0F172A]">
                                    {loc.venueName || doc.locality || "Independent Clinic"}
                                  </div>
                                  <div className="mt-0.5 line-clamp-1">{loc.streetAddress}</div>
                                  <a
                                    href={loc.mapsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#1D4ED8] hover:underline"
                                  >
                                    Google Maps ↗
                                  </a>
                                </>
                              );
                            })()}
                          </td>
                      <td className="px-3 py-3.5">
                        {doc.rating > 0 ? (
                          <span className="tabular-nums inline-flex items-center gap-1 font-bold text-[#0F172A]">
                            <Star
                              className="h-3.5 w-3.5 fill-[#F59E0B] text-[#D97706]"
                              aria-hidden="true"
                            />
                            {doc.rating.toFixed(1)}
                            <span className="font-normal text-[#475569]">
                              ({doc.reviewCount})
                            </span>
                          </span>
                        ) : (
                          <span className="text-[#475569]">—</span>
                        )}
                      </td>
                      <td className="max-w-[230px] px-3 py-3.5 text-[#0F172A]">
                        {doc.capabilities.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {doc.capabilities.slice(0, 2).map((c) => (
                              <span
                                key={c.conditionOrProcedure}
                                className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[11px] font-medium text-[#0F172A]"
                              >
                                {c.conditionOrProcedure}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[#64748B]">
                            {doc.consultationFee ? `Fee: ${doc.consultationFee}` : "Fee: N/A"}
                          </span>
                        )}
                      </td>
                      <td className="tabular-nums px-3 py-3.5 text-right font-display text-base font-extrabold text-[#1D4ED8]">
                        {activeScore}
                        {typeof activeScore === "number" && (
                          <span className="text-[11px] font-medium text-[#475569]">/100</span>
                        )}
                      </td>
                      <td className="py-3.5 pl-3 pr-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-pressed={isCompared}
                            onClick={() => toggleCompare(doc)}
                            title="Compare"
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                              isCompared
                                ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                                : "border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9]"
                            }`}
                          >
                            <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-pressed={isSaved}
                            onClick={() => toggleSave(doc)}
                            title="Save"
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                              isSaved
                                ? "border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]"
                                : "border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9]"
                            }`}
                          >
                            <Bookmark
                              className={`h-3.5 w-3.5 ${isSaved ? "fill-[#D97706]" : ""}`}
                              aria-hidden="true"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSelectedDoctor(doc)}
                            className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                          >
                            Profile
                          </button>
                          <button
                            type="button"
                            onClick={() => setBookingDoctor(doc)}
                            className="rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
                          >
                            Book Visit
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredDoctors.map((doc) => (
            <DoctorCard
              key={doc.id}
              doctor={doc}
              activeCategory={category}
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
