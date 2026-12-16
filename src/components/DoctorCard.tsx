"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Bookmark,
  Building2,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Columns2,
  Copy,
  ExternalLink,
  IndianRupee,
  MapPin,
  MessageSquareQuote,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Star,
  Stethoscope,
} from "lucide-react";
import type { RankingCategory } from "@/lib/clinical-triage";
import { formatConsultationFee, formatDoctorLocation } from "@/lib/doctor-display";
import type { RankedDoctor } from "@/lib/ranking";

interface DoctorCardProps {
  doctor: RankedDoctor;
  activeCategory: RankingCategory;
  onInspect: (doctor: RankedDoctor) => void;
  onBook?: (doctor: RankedDoctor) => void;
  isCompared?: boolean;
  isSaved?: boolean;
  onToggleCompare?: (doctor: RankedDoctor) => void;
  onToggleSave?: (doctor: RankedDoctor) => void;
}

const SCORE_LABELS: Array<{ key: keyof RankedDoctor["scores"]; label: string }> = [
  { key: "expertise", label: "Capability" },
  { key: "trust", label: "Trust" },
  { key: "transparency", label: "Verified" },
  { key: "availability", label: "Access" },
];

const CATEGORY_SCORE_TITLES: Record<RankingCategory, string> = {
  overall: "Match",
  expertise: "Capability",
  trust: "Trust",
  transparency: "Verified",
  availability: "Access",
};

function formatVerificationSeal(status: string | undefined) {
  switch (status) {
    case "NMC_VERIFIED":
      return {
        label: "NMC Verified",
        className: "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]",
        verified: true,
      };
    case "IMA_VERIFIED":
      return {
        label: "IMA Verified",
        className: "border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]",
        verified: true,
      };
    case "SELF_CLAIMED":
      return {
        label: "Doctor Claimed",
        className: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]",
        verified: true,
      };
    case "HOSPITAL_LISTED":
      return {
        label: "Hospital Listed",
        className: "border-[#E2E8F0] bg-[#F1F5F9] text-[#334155]",
        verified: true,
      };
    default:
      return {
        label: "Public Directory",
        className: "border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]",
        verified: false,
      };
  }
}

export function DoctorCard({
  doctor,
  activeCategory,
  onInspect,
  onBook,
  isCompared = false,
  isSaved = false,
  onToggleCompare,
  onToggleSave,
}: DoctorCardProps) {
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);

  const heroPhoto = doctor.images[0]?.url;
  const activeScore =
    activeCategory === "expertise"
      ? (doctor.scores.expertise ?? "N/A")
      : doctor.scores[activeCategory];
  const seal = formatVerificationSeal(doctor.verificationStatus);
  const loc = formatDoctorLocation(doctor);
  const fee = formatConsultationFee(doctor);

  const hasInsights =
    doctor.capabilities.length > 0 ||
    Boolean(doctor.evidenceQuotes?.[0]) ||
    Boolean(doctor.reviewSummary) ||
    Boolean(doctor.llmVerification?.suitabilityReason);

  const opdSchedule = doctor.openingHours.morning
    ? `${doctor.openingHours.morning}${
        doctor.openingHours.evening ? ` · ${doctor.openingHours.evening}` : ""
      }`
    : doctor.openingHours.weekdayText?.[0] || "N/A — confirm OPD timing with clinic";

  const lastCheckedStr = doctor.lastVerifiedAt
    ? new Date(doctor.lastVerifiedAt).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  function handleCopyAddress() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      const fullCopy = loc.venueName
        ? `${loc.venueName}, ${loc.streetAddress}`
        : loc.streetAddress;
      navigator.clipboard.writeText(fullCopy);
      setCopiedAddr(true);
      setTimeout(() => setCopiedAddr(false), 1800);
    }
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-[0_2px_14px_-4px_rgba(15,23,42,0.06)] transition-all hover:border-[#93C5FD] hover:shadow-[0_12px_28px_-12px_rgba(29,78,216,0.14)]">
      {/* Header Row: Doctor Identity + Quick Score */}
      <div className="flex flex-col gap-4 px-5 pt-5 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#EFF6FF]">
            {heroPhoto ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={heroPhoto}
                alt={doctor.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="font-display flex h-full w-full items-center justify-center bg-gradient-to-br from-[#EFF6FF] to-[#E0F2FE] text-base font-extrabold text-[#1D4ED8]">
                {doctor.name.replace(/^Dr\.?\s*/i, "").slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums rounded-md bg-[#F1F5F9] px-2 py-0.5 text-[11px] font-bold text-[#475569]">
                #{String(doctor.rankPosition).padStart(2, "0")}
              </span>
              <button
                type="button"
                onClick={() => onInspect(doctor)}
                className="font-display text-left text-lg font-extrabold text-[#0F172A] hover:text-[#1D4ED8] hover:underline"
              >
                {doctor.name}
              </button>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${seal.className}`}
              >
                {seal.verified ? (
                  <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                {seal.label}
              </span>
              {doctor.isOpenNow && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#059669]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" aria-hidden="true" />
                  Open Now
                </span>
              )}
              {doctor.llmVerification && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    doctor.llmVerification.fitTier === "confirm_details"
                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                      : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]"
                  }`}
                >
                  {doctor.llmVerification.fitTier === "strong_match"
                    ? "Verified Fit"
                    : doctor.llmVerification.fitTier === "confirm_details"
                      ? "Confirm Clinic Details"
                      : "Matched Profile"}
                </span>
              )}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
              <span className="inline-flex items-center gap-1 font-bold text-[#1D4ED8]">
                <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
                {doctor.primarySpecialty}
              </span>
              {doctor.qualifications && (
                <span className="text-[#475569]">· {doctor.qualifications}</span>
              )}
              {doctor.yearsExperience && (
                <span className="tabular-nums font-medium text-[#334155]">
                  · {doctor.yearsExperience} yrs experience
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right Compact Badges: Match Score + Rating (only when rated) */}
        <div className="flex shrink-0 items-center gap-3 self-start">
          {doctor.rating > 0 && (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-center">
              <div className="tabular-nums inline-flex items-center gap-1 text-sm font-extrabold text-[#92400E]">
                <Star className="h-3.5 w-3.5 fill-[#F59E0B] text-[#D97706]" aria-hidden="true" />
                {doctor.rating.toFixed(1)}
              </div>
              <div className="text-[10px] font-semibold text-[#B45309]">
                {doctor.reviewCount} reviews
              </div>
            </div>
          )}

          <div className="rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] px-3.5 py-1.5 text-center">
            <div className="text-[10px] font-semibold text-[#1E40AF]">
              {CATEGORY_SCORE_TITLES[activeCategory]}
            </div>
            <div className="font-display tabular-nums text-lg font-extrabold leading-tight text-[#1D4ED8]">
              {activeScore}
              {typeof activeScore === "number" && (
                <span className="text-[11px] font-semibold text-[#64748B]">/100</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Clear 2-Box Clinical Details Grid (Address + Maps | Fee + OPD Timings) */}
      <div className="mx-5 grid gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 md:grid-cols-12">
        {/* Left: Clinic / Sitting Address + Direct Google Maps link */}
        <div className="flex flex-col justify-between gap-2 md:col-span-7 md:border-r md:border-[#E2E8F0] md:pr-4">
          <div className="flex items-start gap-2.5">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <div className="text-xs font-bold text-[#0F172A]">
                {loc.venueName || "Clinic / Consultation Address"}
              </div>
              <p className="text-xs leading-relaxed text-[#475569]">
                {loc.streetAddress}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pl-6">
            <a
              href={loc.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-white px-2.5 py-1 text-xs font-bold text-[#1D4ED8] transition-colors hover:bg-[#EFF6FF]"
            >
              Open in Google Maps
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
            <button
              type="button"
              onClick={handleCopyAddress}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            >
              {copiedAddr ? (
                <>
                  <Check className="h-3 w-3 text-[#059669]" aria-hidden="true" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" /> Copy address
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right: Clear Checkup Fee (Exact or N/A + Range), Timings & Practice Setting */}
        <div className="grid gap-2.5 text-xs md:col-span-5 md:pl-1">
          <div className="flex items-start justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#475569]">
              <IndianRupee className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
              Checkup Fee
            </span>
            <div className="text-right">
              <span className="tabular-nums font-extrabold text-[#0F172A]">
                {fee.display}
              </span>
              {fee.rangeHint && (
                <div className="text-[11px] font-medium text-[#64748B]">
                  {fee.rangeHint}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-start justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#475569]">
              <Clock className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              OPD Hours
            </span>
            <span className="text-right font-medium text-[#334155]">
              {opdSchedule}
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#475569]">
              <Building2 className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
              Setting
            </span>
            <span className="font-semibold text-[#0F172A]">
              {doctor.hospital ? "Hospital" : "Private Clinic"}
              {doctor.telehealthAvailable ? " · Telehealth" : ""}
            </span>
          </div>
        </div>
      </div>

      {/* Patient Evidence Row — Rendered ONLY when real patient capabilities or review excerpts exist */}
      {hasInsights && (
        <div className="mx-5 mt-3 rounded-xl border border-[#DBEAFE] bg-[#F8FAFF] px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-bold text-[#1E40AF]">
              <MessageSquareQuote className="h-3.5 w-3.5" aria-hidden="true" />
              Verified Patient Mentions
            </span>
            {doctor.capabilities.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {doctor.capabilities.slice(0, 3).map((cap) => (
                  <span
                    key={cap.conditionOrProcedure}
                    className="rounded-full border border-[#BFDBFE] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A]"
                  >
                    {cap.conditionOrProcedure}{" "}
                    <span className="tabular-nums text-[#1D4ED8]">({cap.mentionCount})</span>
                  </span>
                ))}
              </div>
            )}
          </div>
          {doctor.llmVerification?.suitabilityReason && (
            <p className="mt-1.5 leading-relaxed text-[#0F172A]">
              <span className="font-semibold text-[#1E40AF]">AI Audit: </span>
              {doctor.llmVerification.suitabilityReason}
              {doctor.llmVerification.verificationNote ? (
                <span className="ml-1.5 font-medium text-[#B45309]">
                  ({doctor.llmVerification.verificationNote})
                </span>
              ) : null}
            </p>
          )}
          {doctor.evidenceQuotes[0] ? (
            <p className="mt-1.5 italic leading-relaxed text-[#475569]">
              &ldquo;{doctor.evidenceQuotes[0].quote}&rdquo;
            </p>
          ) : (
            doctor.reviewSummary && (
              <p className="mt-1.5 line-clamp-2 leading-relaxed text-[#475569]">
                {doctor.reviewSummary}
              </p>
            )
          )}
        </div>
      )}

      {/* Expandable 4-Pillar Score Breakdown */}
      {showBreakdown && (
        <div className="mx-5 mt-3 grid grid-cols-2 gap-2.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:grid-cols-4">
          {SCORE_LABELS.map(({ key, label }) => {
            const val = doctor.scores[key];
            return (
              <div key={key} className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-2">
                <div className="flex items-center justify-between text-xs font-medium text-[#475569]">
                  <span>{label}</span>
                  <span className="tabular-nums font-bold text-[#0F172A]">
                    {val === null ? "N/A" : val}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                  <div
                    className={`h-full rounded-full ${
                      key === activeCategory ? "bg-[#1D4ED8]" : "bg-[#64748B]"
                    }`}
                    style={{ width: `${val ?? 0}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Action Footer */}
      <div className="mt-4 flex flex-col gap-3 border-t border-[#F1F5F9] bg-white px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B]">
          <span>Sources: {doctor.dataSources.map((s) => s.label).join(", ")}</span>
          {lastCheckedStr && (
            <span className={doctor.isStaleVerification ? "font-semibold text-[#B45309]" : ""}>
              · Checked {lastCheckedStr}
            </span>
          )}
          <button
            type="button"
            aria-expanded={showBreakdown}
            onClick={() => setShowBreakdown((prev) => !prev)}
            className="inline-flex items-center gap-0.5 font-semibold text-[#1D4ED8] hover:underline"
          >
            {showBreakdown ? "Hide scores" : "Score breakdown"}
            {showBreakdown ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {doctor.phone && (
            <a
              href={`tel:${doctor.phone}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC]"
            >
              <Phone className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
              Call
            </a>
          )}
          {onToggleCompare && (
            <button
              type="button"
              aria-pressed={isCompared}
              onClick={() => onToggleCompare(doctor)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                isCompared
                  ? "border-[#0F172A] bg-[#0F172A] text-white"
                  : "border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
              {isCompared ? "Comparing" : "Compare"}
            </button>
          )}
          {onToggleSave && (
            <button
              type="button"
              aria-pressed={isSaved}
              aria-label={isSaved ? `Remove ${doctor.name} from saved` : `Save ${doctor.name}`}
              onClick={() => onToggleSave(doctor)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                isSaved
                  ? "border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
                  : "border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
              }`}
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${isSaved ? "fill-[#D97706] text-[#B45309]" : ""}`}
                aria-hidden="true"
              />
              {isSaved ? "Saved" : "Save"}
            </button>
          )}
          <button
            type="button"
            onClick={() => onInspect(doctor)}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC]"
          >
            Full Profile
          </button>
          {onBook && (
            <button
              type="button"
              onClick={() => onBook(doctor)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#1E40AF]"
            >
              <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Book Visit
            </button>
          )}
          <Link
            href={`/doctors/${doctor.id}`}
            aria-label={`Open standalone page for ${doctor.name}`}
            title="Open standalone profile page"
            className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#1D4ED8]"
          >
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </article>
  );
}
