"use client";

import {
  Building2,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  Globe,
  IndianRupee,
  MapPin,
  MessageSquareQuote,
  Phone,
  ShieldAlert,
  Star,
  ThumbsUp,
} from "lucide-react";
import { formatConsultationFee, formatDoctorLocation } from "@/lib/doctor-display";
import type { DoctorRecordDTO } from "@/lib/ranking";

interface DoctorProfileDossierProps {
  doctor: DoctorRecordDTO;
  onBook?: () => void;
}

export function DoctorProfileDossier({ doctor, onBook }: DoctorProfileDossierProps) {
  const loc = formatDoctorLocation(doctor);
  const fee = formatConsultationFee(doctor);

  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-4">
          <div className="h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-[#EFF6FF]">
            {doctor.images[0]?.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={doctor.images[0].url}
                alt={doctor.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="font-display flex h-full w-full items-center justify-center text-2xl font-extrabold text-[#1D4ED8]">
                {doctor.name.replace(/^Dr\.?\s*/i, "").slice(0, 2).toUpperCase()}
              </div>
            )}
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-extrabold text-[#0F172A]">{doctor.name}</h2>
              {doctor.verificationStatus && (
                <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-xs font-semibold text-[#92400E]">
                  {doctor.verificationStatus.replace(/_/g, " ")}
                  {doctor.nmcRegNo ? ` · ${doctor.nmcRegNo}` : ""}
                </span>
              )}
              {doctor.isOpenNow && (
                <span className="rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-semibold text-[#059669]">
                  Open Today
                </span>
              )}
              {doctor.isSampleData && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-medium text-[#92400E]">
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  Starter Sample
                </span>
              )}
            </div>
            <p className="mt-1 text-sm font-bold text-[#1D4ED8]">
              {doctor.primarySpecialty}
              {doctor.qualifications ? ` · ${doctor.qualifications}` : ""}
            </p>
            {doctor.subSpecialties.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {doctor.subSpecialties.map((s) => (
                  <span
                    key={s}
                    className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-xs font-medium text-[#334155]"
                  >
                    {s}
                  </span>
                ))}
              </div>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-[#475569]">
              {doctor.rating > 0 && (
                <span className="tabular-nums inline-flex items-center gap-1 font-bold text-[#0F172A]">
                  <Star className="h-4 w-4 fill-[#F59E0B] text-[#D97706]" aria-hidden="true" />
                  {doctor.rating.toFixed(1)} ({doctor.reviewCount} reviews)
                </span>
              )}
              {doctor.yearsExperience && (
                <span className="tabular-nums">{doctor.yearsExperience} years experience</span>
              )}
              <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A]">
                <IndianRupee className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                Checkup Fee: {fee.display}
                {fee.rangeHint ? ` (${fee.rangeHint})` : ""}
              </span>
              {doctor.telehealthAvailable && (
                <span className="font-semibold text-[#059669]">Telehealth available</span>
              )}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap gap-2">
          {onBook && (
            <button
              type="button"
              onClick={onBook}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#1E40AF]"
            >
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              Book Visit &amp; Attach Docs
            </button>
          )}
          {doctor.phone && (
            <a
              href={`tel:${doctor.phone}`}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2 text-xs font-bold text-[#065F46] hover:bg-[#D1FAE5]"
            >
              <Phone className="h-3.5 w-3.5" aria-hidden="true" />
              {doctor.phone}
            </a>
          )}
          <a
            href={loc.mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-bold text-[#1D4ED8] hover:bg-[#DBEAFE]"
          >
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            Google Maps
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
          {doctor.websiteUrl && (
            <a
              href={doctor.websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              <Globe className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
              Website
            </a>
          )}
        </div>
      </div>

      {/* Bio */}
      {doctor.bio && (
        <p className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-sm leading-relaxed text-[#334155]">
          {doctor.bio}
        </p>
      )}

      {/* Availability, Address & Checkup Fee Cards */}
      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
            <MapPin className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Clinic Sitting Address &amp; Map
          </h3>
          {loc.venueName && (
            <div className="mt-2 text-xs font-bold text-[#0F172A]">{loc.venueName}</div>
          )}
          <p className="mt-1 text-xs leading-relaxed text-[#475569]">{loc.streetAddress}</p>
          <a
            href={loc.mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2.5 inline-flex items-center gap-1 text-xs font-bold text-[#1D4ED8] hover:underline"
          >
            Open Clinic Pin on Google Maps
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </section>

        <section className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
            <CalendarClock className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Checkup Fee &amp; OPD Timings
          </h3>
          <div className="mt-2 space-y-1.5 text-xs text-[#475569]">
            <p>
              <strong className="text-[#0F172A]">Consultation Fee:</strong>{" "}
              <span className="tabular-nums font-bold text-[#0F172A]">{fee.display}</span>
              {fee.rangeHint ? ` (${fee.rangeHint})` : ""}
            </p>
            {doctor.openingHours.morning && (
              <p>
                <strong className="text-[#0F172A]">Morning OPD:</strong> {doctor.openingHours.morning}
              </p>
            )}
            {doctor.openingHours.evening && (
              <p>
                <strong className="text-[#0F172A]">Evening OPD:</strong> {doctor.openingHours.evening}
              </p>
            )}
            {doctor.openingHours.weekdayText?.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {!doctor.openingHours.morning && !doctor.openingHours.weekdayText?.length && (
              <p>OPD Schedule: N/A — confirm consultation slot with clinic.</p>
            )}
            {doctor.hospital && (
              <p className="pt-1 flex items-center gap-1">
                <Building2 className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
                Affiliated with <strong>{doctor.hospital.name}</strong>
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Review-Extracted Capabilities & Care Style (shown only when available) */}
      {(doctor.capabilities.length > 0 ||
        doctor.careStyleTags.length > 0 ||
        doctor.reviewSummary) && (
        <section className="rounded-2xl border border-[#DBEAFE] bg-[#F8FAFF] p-5">
          <h3 className="flex items-center gap-2 text-xs font-bold text-[#1E40AF]">
            <MessageSquareQuote className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Verified Patient Insights
          </h3>
          {doctor.reviewSummary && (
            <p className="mt-2 text-sm leading-relaxed text-[#334155]">{doctor.reviewSummary}</p>
          )}

          {doctor.careStyleTags.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {doctor.careStyleTags.map((tag) => (
                <span
                  key={tag.tag}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${
                    tag.sentiment === "positive"
                      ? "border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                      : "border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
                  }`}
                >
                  <ThumbsUp className="h-3 w-3" aria-hidden="true" />
                  {tag.tag} ({tag.count})
                </span>
              ))}
            </div>
          )}

          {doctor.capabilities.length > 0 && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {doctor.capabilities.map((cap) => (
                <div
                  key={cap.conditionOrProcedure}
                  className="rounded-xl border border-[#E2E8F0] bg-white p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#0F172A]">
                      {cap.conditionOrProcedure}
                    </span>
                    <span className="tabular-nums rounded-full bg-[#EFF6FF] px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                      {cap.mentionCount} mention{cap.mentionCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  {cap.sampleQuote && (
                    <p className="mt-1.5 text-xs italic leading-relaxed text-[#475569]">
                      &ldquo;{cap.sampleQuote}&rdquo;
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Public Image Gallery */}
      {doctor.images.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-bold text-[#0F172A]">
            Clinic Images ({doctor.images.length})
          </h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {doctor.images.map((img) => (
              <div
                key={img.id}
                className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.url}
                  alt={img.caption || doctor.name}
                  className="h-36 w-full object-cover"
                />
                <div className="bg-white px-2.5 py-1.5 text-xs text-[#475569]">
                  {img.caption || img.source}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Public Reviews */}
      {doctor.reviews.length > 0 && (
        <section>
          <h3 className="mb-3 text-sm font-bold text-[#0F172A]">
            Patient Feedback &amp; Reviews ({doctor.reviews.length})
          </h3>
          <div className="space-y-3">
            {doctor.reviews.map((rev) => (
              <div
                key={rev.id}
                className="rounded-xl border border-[#E2E8F0] bg-white p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#0F172A]">
                      {rev.authorName}
                    </span>
                    <span className="tabular-nums inline-flex items-center gap-0.5 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-xs font-bold text-[#92400E]">
                      <Star className="h-3 w-3 fill-[#F59E0B] text-[#D97706]" aria-hidden="true" />
                      {rev.rating.toFixed(1)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[#64748B]">
                    {rev.publishedAt && <span>{rev.publishedAt}</span>}
                    <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 font-medium text-[#334155]">
                      {rev.source}
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#475569]">
                  {rev.text}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Source Provenance */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
        <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#0F172A]">
          <CheckCircle2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
          Data Provenance &amp; Verification Sources
        </h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {doctor.dataSources.map((src) =>
            src.url ? (
              <a
                key={`${src.source}-${src.label}`}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                {src.label}
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            ) : (
              <span
                key={`${src.source}-${src.label}`}
                className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-medium text-[#334155]"
              >
                {src.label}
              </span>
            )
          )}
        </div>
      </section>
    </div>
  );
}
