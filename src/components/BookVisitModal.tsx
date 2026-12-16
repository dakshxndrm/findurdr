"use client";

import { useState } from "react";
import Link from "next/link";
import {
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  FileUp,
  Lock,
  MapPin,
  ShieldCheck,
  UploadCloud,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthGate } from "@/components/AuthGate";
import { AccessibleModal } from "@/components/AccessibleModal";
import { formatConsultationFee, formatDoctorLocation } from "@/lib/doctor-display";
import type { RankedDoctor } from "@/lib/ranking";

interface BookVisitModalProps {
  doctor: RankedDoctor | null;
  onClose: () => void;
}

const SLOT_OPTIONS = [
  "Morning OPD (9:30 AM – 1:00 PM)",
  "Afternoon OPD (1:30 PM – 4:30 PM)",
  "Evening OPD (5:00 PM – 8:30 PM)",
];

const DOC_CATEGORIES = [
  "Lab Report",
  "Prescription",
  "Imaging / X-Ray",
  "Discharge Summary",
  "Other",
];

function defaultTomorrowDate(): string {
  const d = new Date(Date.now() + 86400_000);
  return d.toISOString().slice(0, 10);
}

export function BookVisitModal({ doctor, onClose }: BookVisitModalProps) {
  const { user } = useAuth();
  const [visitDate, setVisitDate] = useState(defaultTomorrowDate);
  const [visitSlot, setVisitSlot] = useState(SLOT_OPTIONS[0]);
  const [patientPhone, setPatientPhone] = useState("");
  const [reason, setReason] = useState("");

  // Optional initial health document on booking
  const [docTitle, setDocTitle] = useState("");
  const [docCategory, setDocCategory] = useState(DOC_CATEGORIES[0]);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docNotes, setDocNotes] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{
    appointmentId: string;
    uploadedDocName: string | null;
    storageMode: string;
  } | null>(null);

  if (!doctor) return null;

  const loc = formatDoctorLocation(doctor);
  const fee = formatConsultationFee(doctor);

  async function handleBookAndUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!doctor || !user) return;
    setSubmitting(true);
    setError(null);

    try {
      const idToken = await user.getIdToken();
      const apptResp = await fetch("/api/appointments", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          doctorId: doctor.id,
          visitDate,
          visitSlot,
          patientName: user.displayName || user.email?.split("@")[0] || "Patient",
          patientPhone,
          reason,
        }),
      });
      const apptData = await apptResp.json();
      if (!apptResp.ok) {
        throw new Error(apptData.error || "Could not complete appointment booking.");
      }

      let uploadedDocName: string | null = null;
      let storageMode: string = apptData.storageMode || "staged_db";

      if (docFile) {
        const fd = new FormData();
        fd.append("appointmentId", apptData.appointment.id);
        fd.append("title", docTitle.trim() || docFile.name);
        fd.append("category", docCategory);
        fd.append("notes", docNotes);
        fd.append("file", docFile);

        const docResp = await fetch("/api/documents", {
          method: "POST",
          headers: { Authorization: `Bearer ${idToken}` },
          body: fd,
        });
        const docData = await docResp.json();
        if (!docResp.ok) {
          throw new Error(
            docData.error || "Visit booked, but the health document failed to upload."
          );
        }
        uploadedDocName = docData.document?.title || docFile.name;
        storageMode = docData.storageMode || storageMode;
      }

      setConfirmed({
        appointmentId: apptData.appointment.id,
        uploadedDocName,
        storageMode,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Booking failed.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AccessibleModal
      open={Boolean(doctor)}
      onClose={onClose}
      titleId="book-visit-modal-title"
      closeLabel={`Close booking dialog for ${doctor.name}`}
      maxWidthClass="max-w-2xl"
      header={
        <div>
          <h2
            id="book-visit-modal-title"
            className="font-display text-lg font-extrabold text-[#0F172A] sm:text-xl"
          >
            Book Visit &amp; Share Health Records
          </h2>
          <p className="text-xs text-[#475569]">
            Schedule an OPD visit and attach lab reports or prescriptions (read-only for doctor)
          </p>
        </div>
      }
    >
      {/* Header Summary */}
      <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-[#1D4ED8]">{doctor.primarySpecialty}</p>
            <h2 className="font-display text-lg font-extrabold text-[#0F172A] sm:text-xl">
              {doctor.name}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#475569]">
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                {loc.venueName ? `${loc.venueName} — ` : ""}
                {loc.streetAddress}
              </span>
              <a
                href={loc.mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] hover:underline"
              >
                Google Maps <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-right">
            <div className="text-[11px] font-semibold text-[#64748B]">Checkup Fee</div>
            <div className="tabular-nums text-sm font-extrabold text-[#0F172A]">
              {fee.display}
            </div>
            {fee.rangeHint && (
              <div className="text-[11px] font-medium text-[#64748B]">{fee.rangeHint}</div>
            )}
          </div>
        </div>
      </div>

      <div className="p-6">
        {!user ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF] p-4 text-xs text-[#1E3A8A]">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
              <div>
                <p className="font-bold">Sign in or register to book &amp; upload records</p>
                <p className="mt-0.5 text-[#334155]">
                  Your appointment and medical documents stay tied to your account so only you (view &amp; edit) and your booked doctor (read-only) can access them.
                </p>
              </div>
            </div>
            <AuthGate allowGuest={false} />
          </div>
        ) : confirmed ? (
          <div className="space-y-4 py-3 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-[#059669]" aria-hidden="true" />
            <div>
              <h3 className="font-display text-xl font-extrabold text-[#0F172A]">
                Visit Request Confirmed
              </h3>
              <p className="mt-1 text-sm text-[#475569]">
                Booked with <strong>{doctor.name}</strong> for{" "}
                <span className="tabular-nums font-semibold text-[#0F172A]">{visitDate}</span> ({visitSlot}).
              </p>
              <p className="mt-1 text-xs text-[#64748B]">
                Booking Ref: <span className="font-mono font-semibold">{confirmed.appointmentId}</span>
                {confirmed.uploadedDocName && ` · Attached "${confirmed.uploadedDocName}"`}
              </p>
            </div>

            <div className="mx-auto max-w-md rounded-xl border border-[#D1FAE5] bg-[#ECFDF5] p-3.5 text-left text-xs text-[#065F46]">
              <p className="font-bold">Document Permissions Applied:</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                <li>You ({user.email}): Full view, edit, replace, and delete access.</li>
                <li>{doctor.name}: Strict read-only access for treatment review.</li>
                <li>
                  Storage target:{" "}
                  {confirmed.storageMode === "google_drive"
                    ? "Google Drive Health Folder"
                    : "Encrypted App Staging Vault (ready for Drive / Cloud Server)"}
                </li>
              </ul>
            </div>

            <div className="flex flex-wrap justify-center gap-3 pt-2">
              <Link
                href="/appointments"
                onClick={onClose}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-5 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
              >
                <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
                Manage Visit &amp; Health Docs
              </Link>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex min-h-[42px] items-center rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleBookAndUpload} className="space-y-4">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="book-visit-date"
                  className="mb-1 block text-xs font-semibold text-[#334155]"
                >
                  Preferred Visit Date
                </label>
                <input
                  id="book-visit-date"
                  type="date"
                  required
                  value={visitDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(e) => setVisitDate(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="book-visit-slot"
                  className="mb-1 block text-xs font-semibold text-[#334155]"
                >
                  OPD Time Window
                </label>
                <select
                  id="book-visit-slot"
                  value={visitSlot}
                  onChange={(e) => setVisitSlot(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8]"
                >
                  {SLOT_OPTIONS.map((slot) => (
                    <option key={slot} value={slot}>
                      {slot}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="book-patient-phone"
                  className="mb-1 block text-xs font-semibold text-[#334155]"
                >
                  Contact Phone (Optional)
                </label>
                <input
                  id="book-patient-phone"
                  type="tel"
                  value={patientPhone}
                  onChange={(e) => setPatientPhone(e.target.value)}
                  placeholder="+91 98..."
                  className="min-h-[42px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8]"
                />
              </div>

              <div>
                <label
                  htmlFor="book-visit-reason"
                  className="mb-1 block text-xs font-semibold text-[#334155]"
                >
                  Reason for Visit (Optional)
                </label>
                <input
                  id="book-visit-reason"
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g., Knee pain follow-up, blood pressure review"
                  className="min-h-[42px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8]"
                />
              </div>
            </div>

            {/* Health Document Upload Panel */}
            <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                  <UploadCloud className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                  <span>Attach Health Documents for Treatment (Optional)</span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#059669]">
                  <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  You: Edit · Doctor: Read-Only
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="book-doc-title"
                    className="mb-1 block text-[11px] font-semibold text-[#475569]"
                  >
                    Document Title
                  </label>
                  <input
                    id="book-doc-title"
                    type="text"
                    value={docTitle}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="e.g., CBC & Thyroid Panel Dec 2026"
                    className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="book-doc-category"
                    className="mb-1 block text-[11px] font-semibold text-[#475569]"
                  >
                    Document Type
                  </label>
                  <select
                    id="book-doc-category"
                    value={docCategory}
                    onChange={(e) => setDocCategory(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#1D4ED8]"
                  >
                    {DOC_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="book-doc-file"
                    className="mb-1 block text-[11px] font-semibold text-[#475569]"
                  >
                    File (PDF, JPG, PNG, DOCX up to 4 MB)
                  </label>
                  <label className="flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#94A3B8] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:border-[#1D4ED8]">
                    <FileUp className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                    <span className="truncate">
                      {docFile ? docFile.name : "Choose report or scan..."}
                    </span>
                    <input
                      id="book-doc-file"
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
                      onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                      className="sr-only"
                    />
                  </label>
                </div>
                <div>
                  <label
                    htmlFor="book-doc-notes"
                    className="mb-1 block text-[11px] font-semibold text-[#475569]"
                  >
                    Note for Doctor (Optional)
                  </label>
                  <input
                    id="book-doc-notes"
                    type="text"
                    value={docNotes}
                    onChange={(e) => setDocNotes(e.target.value)}
                    placeholder="e.g., Fasting sample taken last week"
                    className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#1D4ED8]"
                  />
                </div>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#DC2626]">
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
              <p className="text-[11px] text-[#64748B]">
                Booking as <strong>{user.displayName || user.email}</strong>
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] rounded-xl border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-5 py-2 text-xs font-bold text-white shadow-xs transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
                >
                  <CalendarCheck2 className="h-4 w-4" aria-hidden="true" />
                  {submitting
                    ? "Booking..."
                    : docFile
                      ? "Confirm Visit & Upload Doc"
                      : "Confirm Visit Booking"}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </AccessibleModal>
  );
}
