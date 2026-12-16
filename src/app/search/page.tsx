"use client";

import { useCallback, useEffect, useState } from "react";
import { Database, Globe, MapPin, Search } from "lucide-react";
import type { RankedDoctor } from "@/lib/ranking";
import { BookVisitModal } from "@/components/BookVisitModal";
import { CityMap } from "@/components/CityMap";
import { DoctorCard } from "@/components/DoctorCard";
import { DoctorProfileModal } from "@/components/DoctorProfileModal";

export default function SearchDoctorPage() {
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("Kota, Rajasthan");
  const [doctors, setDoctors] = useState<RankedDoctor[]>([]);
  const [source, setSource] = useState<"database" | "web" | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState<RankedDoctor | null>(null);
  const [bookingDoctor, setBookingDoctor] = useState<RankedDoctor | null>(null);

  const runSearch = useCallback(async (qVal: string, cityVal: string) => {
    const trimmed = qVal.trim();
    if (trimmed.length < 2) {
      setError("Please enter at least 2 characters (e.g. a doctor or hospital name).");
      return;
    }

    setLoading(true);
    setError(null);
    setStatusMessage(null);
    setHasSearched(true);

    try {
      const params = new URLSearchParams({
        q: trimmed,
        city: cityVal.trim() || "Kota, Rajasthan",
        fetchWeb: "true",
      });
      const resp = await fetch(`/api/doctors/search?${params.toString()}`);
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Doctor search failed.");
      }
      setDoctors(data.doctors || []);
      setSource(data.source || "database");
      if (data.message) {
        setStatusMessage(data.message);
      } else if (data.llmMeta?.usedLlm && data.llmMeta.listSummary) {
        setStatusMessage(`AI-verified (${data.llmMeta.returnedCount}/${data.llmMeta.checkedCount} Supabase profiles): ${data.llmMeta.listSummary}`);
      } else if (data.source === "web" && (data.doctors || []).length > 0) {
        setStatusMessage(
          "Doctor wasn't in our database yet — fetched live from public web sources and saved to Supabase."
        );
      } else if (data.source === "database" && (data.doctors || []).length > 0) {
        setStatusMessage("Loaded directly from FindUrDr. verified database.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search request failed.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const qParam = params.get("q")?.trim();
    const cityParam = params.get("city")?.trim();
    if (cityParam) setCity(cityParam);
    if (qParam) {
      setQuery(qParam);
      void runSearch(qParam, cityParam || "Kota, Rajasthan");
    }
  }, [runSearch]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runSearch(query, city);
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-7 sm:px-6 sm:py-9">
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-7">
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-3xl">
          Search Any Doctor by Name
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-[#475569]">
          Checks verified profiles in Supabase first. If the doctor isn&apos;t indexed yet, FindUrDr. queries public Google Places, OpenStreetMap, and clinic websites and saves the profile automatically.
        </p>

        <form onSubmit={handleSubmit} className="mt-5 grid gap-3 sm:grid-cols-12">
          <div className="relative sm:col-span-6">
            <Search
              className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="Doctor or hospital name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Dr. Rajesh Sharma, Sudha Hospital..."
              className="min-h-[44px] w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] py-2.5 pl-10 pr-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>
          <div className="relative sm:col-span-4">
            <MapPin
              className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#1D4ED8]"
              aria-hidden="true"
            />
            <input
              type="text"
              aria-label="City"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="City (e.g. Kota, Rajasthan)"
              className="min-h-[44px] w-full rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] py-2.5 pl-10 pr-3 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:bg-white"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60 sm:col-span-2"
          >
            {loading ? "Searching..." : "Search"}
          </button>
        </form>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs font-medium text-[#DC2626]"
          >
            {error}
          </div>
        )}

        {!loading && statusMessage && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs font-medium text-[#334155]">
            {source === "web" ? (
              <Globe className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            ) : (
              <Database className="h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
            )}
            <span>{statusMessage}</span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#475569]">
          Searching database first, then checking public web sources if needed...
        </div>
      ) : hasSearched && doctors.length === 0 ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center">
          <p className="font-display text-base font-bold text-[#0F172A]">
            No matching doctors found for &ldquo;{query}&rdquo; in {city}.
          </p>
          <p className="mt-1 text-sm text-[#475569]">
            Check spelling, include a surname or clinic name, or try removing &ldquo;Dr.&rdquo;.
          </p>
        </div>
      ) : doctors.length > 0 ? (
        <div className="space-y-6">
          <CityMap doctors={doctors} onSelectDoctor={(doc) => setSelectedDoctor(doc)} />
          <div className="space-y-4">
            {doctors.map((doc) => (
              <DoctorCard
                key={doc.id}
                doctor={doc}
                activeCategory="overall"
                onInspect={(d) => setSelectedDoctor(d)}
                onBook={(d) => setBookingDoctor(d)}
              />
            ))}
          </div>
        </div>
      ) : null}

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
    </div>
  );
}
