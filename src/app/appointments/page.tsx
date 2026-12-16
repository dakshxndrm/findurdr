"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CalendarCheck2,
  CheckCircle2,
  ExternalLink,
  FileText,
  FileUp,
  HardDrive,
  Lock,
  MapPin,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthGate } from "@/components/AuthGate";
import type { AppointmentDTO, HealthDocumentDTO } from "@/lib/appointments-db";

const DOC_CATEGORIES = [
  "Lab Report",
  "Prescription",
  "Imaging / X-Ray",
  "Discharge Summary",
  "Other",
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AppointmentsPage() {
  const { user, loading: authLoading } = useAuth();
  const [appointments, setAppointments] = useState<AppointmentDTO[]>([]);
  const [storageMode, setStorageMode] = useState<"google_drive" | "staged_db">("staged_db");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Upload form state per appointment
  const [uploadApptId, setUploadApptId] = useState<string | null>(null);
  const [docTitle, setDocTitle] = useState("");
  const [docCategory, setDocCategory] = useState(DOC_CATEGORIES[0]);
  const [docNotes, setDocNotes] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Edit document state (patient read_write)
  const [editingDoc, setEditingDoc] = useState<HealthDocumentDTO | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState(DOC_CATEGORIES[0]);
  const [editNotes, setEditNotes] = useState("");
  const [editReplacementFile, setEditReplacementFile] = useState<File | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadAppointments = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const token = await user.getIdToken();
      const resp = await fetch("/api/appointments", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Unable to fetch visits.");
      setAppointments(data.appointments || []);
      if (data.storageMode) setStorageMode(data.storageMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load visits.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void loadAppointments();
    }
  }, [user, loadAppointments]);

  async function handleUpload(e: React.FormEvent, appointmentId: string) {
    e.preventDefault();
    if (!user || !docFile) return;
    setUploading(true);
    setError(null);
    setNotice(null);

    try {
      const token = await user.getIdToken();
      const fd = new FormData();
      fd.append("appointmentId", appointmentId);
      fd.append("title", docTitle.trim() || docFile.name);
      fd.append("category", docCategory);
      fd.append("notes", docNotes);
      fd.append("file", docFile);

      const resp = await fetch("/api/documents", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Upload failed");

      setNotice(`Uploaded "${data.document?.title}" securely.`);
      setUploadApptId(null);
      setDocTitle("");
      setDocNotes("");
      setDocFile(null);
      await loadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleViewDocument(doc: HealthDocumentDTO) {
    if (!user) return;
    if (doc.driveWebViewLink && doc.storageProvider === "google_drive") {
      window.open(doc.driveWebViewLink, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      const token = await user.getIdToken();
      const resp = await fetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) throw new Error("Unable to download document.");
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open file.");
    }
  }

  function startEdit(doc: HealthDocumentDTO) {
    setEditingDoc(doc);
    setEditTitle(doc.title);
    setEditCategory(doc.category);
    setEditNotes(doc.notes || "");
    setEditReplacementFile(null);
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !editingDoc) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);

    try {
      const token = await user.getIdToken();
      const fd = new FormData();
      fd.append("title", editTitle.trim() || editingDoc.title);
      fd.append("category", editCategory);
      fd.append("notes", editNotes);
      if (editReplacementFile) {
        fd.append("file", editReplacementFile);
      }

      const resp = await fetch(`/api/documents/${encodeURIComponent(editingDoc.id)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Could not save edits.");

      setNotice(`Updated "${data.document?.title}".`);
      setEditingDoc(null);
      await loadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save document edit.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(doc: HealthDocumentDTO) {
    if (!user) return;
    setError(null);
    setNotice(null);
    try {
      const token = await user.getIdToken();
      const resp = await fetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Delete failed.");
      setNotice(`Deleted "${doc.title}".`);
      await loadAppointments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header Banner */}
      <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#0F172A] sm:text-3xl">
              My Visits &amp; Health Document Vault
            </h1>
            <p className="mt-1.5 text-sm text-[#475569]">
              Book appointments and upload lab reports, scans, or prescriptions. You retain full{" "}
              <strong className="text-[#0F172A]">view &amp; edit access</strong>; your booked doctor receives{" "}
              <strong className="text-[#059669]">read-only access</strong>.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#DBEAFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#1D4ED8]">
              <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
              {storageMode === "google_drive" ? "Google Drive Connected" : "Encrypted Staging Vault"}
            </span>
            <Link
              href="/"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Book New Visit
            </Link>
          </div>
        </div>
      </section>

      {authLoading ? (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center text-sm text-[#475569]">
          Checking sign-in status...
        </div>
      ) : !user ? (
        <div className="grid gap-6 md:grid-cols-12 md:items-start">
          <div className="rounded-2xl border border-[#DBEAFE] bg-[#EFF6FF] p-6 md:col-span-5">
            <Lock className="h-7 w-7 text-[#1D4ED8]" aria-hidden="true" />
            <h2 className="font-display mt-3 text-lg font-extrabold text-[#0F172A]">
              Sign in required for Visits &amp; Records
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#334155]">
              To keep patient medical records private, only registered users can confirm OPD appointments and upload reports.
            </p>
            <ul className="mt-3 space-y-1.5 text-xs text-[#1E3A8A]">
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                Patient: View, edit, replace, or delete records
              </li>
              <li className="flex items-center gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Booked Doctor: Strict read-only review access
              </li>
              <li className="flex items-center gap-2">
                <HardDrive className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                Supports Google Drive now &amp; cloud server migration next
              </li>
            </ul>
          </div>
          <div className="md:col-span-7">
            <AuthGate allowGuest={false} onSuccess={() => void loadAppointments()} />
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#065F46]">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              {notice}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-semibold text-[#DC2626]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
              Your Booked Visits ({appointments.length})
            </h2>
            <button
              type="button"
              onClick={() => void loadAppointments()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
          </div>

          {appointments.length === 0 && !loading ? (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-10 text-center">
              <CalendarCheck2 className="mx-auto h-10 w-10 text-[#94A3B8]" aria-hidden="true" />
              <h3 className="font-display mt-3 text-base font-bold text-[#0F172A]">
                No appointments booked yet
              </h3>
              <p className="mt-1 text-xs text-[#64748B]">
                Find a specialist on the home directory and click <strong>Book Visit</strong> to schedule an OPD visit and attach health documents.
              </p>
              <Link
                href="/"
                className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-5 py-2 text-xs font-bold text-white hover:bg-[#1E40AF]"
              >
                Browse Kota Doctors
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {appointments.map((appt) => (
                <article
                  key={appt.id}
                  className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs"
                >
                  {/* Appointment Top Header */}
                  <div className="flex flex-col gap-3 border-b border-[#F1F5F9] bg-[#F8FAFC] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#059669]">
                          {appt.status}
                        </span>
                        <span className="tabular-nums text-xs font-bold text-[#0F172A]">
                          {appt.visitDate} · {appt.visitSlot}
                        </span>
                      </div>
                      <h3 className="font-display mt-1 text-lg font-extrabold text-[#0F172A]">
                        <Link href={`/doctors/${appt.doctorId}`} className="hover:text-[#1D4ED8] hover:underline">
                          {appt.doctorName}
                        </Link>
                      </h3>
                      <p className="text-xs font-semibold text-[#1D4ED8]">
                        {appt.doctorSpecialty}
                        {appt.consultationFee ? ` · Checkup Fee: ${appt.consultationFee}` : " · Checkup Fee: N/A"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={appt.mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#BFDBFE] bg-white px-3 py-1.5 text-xs font-bold text-[#1D4ED8] hover:bg-[#EFF6FF]"
                      >
                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                        Google Maps
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                      {appt.doctorPhone && (
                        <a
                          href={`tel:${appt.doctorPhone}`}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A]"
                        >
                          <Phone className="h-3.5 w-3.5 text-[#059669]" aria-hidden="true" />
                          Call Clinic
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setUploadApptId((cur) => (cur === appt.id ? null : appt.id))
                        }
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#1E40AF]"
                      >
                        <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
                        Upload Report
                      </button>
                    </div>
                  </div>

                  {/* Clinic Address & Reason */}
                  <div className="border-b border-[#F1F5F9] px-5 py-3 text-xs text-[#475569]">
                    <div>
                      <strong className="text-[#0F172A]">Clinic Address:</strong> {appt.clinicAddress}
                    </div>
                    {appt.reason && (
                      <div className="mt-1">
                        <strong className="text-[#0F172A]">Visit Reason:</strong> {appt.reason}
                      </div>
                    )}
                  </div>

                  {/* Inline Upload Drawer for this appointment */}
                  {uploadApptId === appt.id && (
                    <form
                      onSubmit={(e) => handleUpload(e, appt.id)}
                      className="border-b border-[#E2E8F0] bg-[#EFF6FF]/60 p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-bold text-[#0F172A]">
                          Upload Health Document for {appt.doctorName}
                        </h4>
                        <span className="text-[11px] font-semibold text-[#1D4ED8]">
                          Your access: View &amp; Edit · Doctor access: Read-Only
                        </span>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-3">
                        <input
                          type="text"
                          required
                          value={docTitle}
                          onChange={(e) => setDocTitle(e.target.value)}
                          placeholder="Report title (e.g., Knee X-Ray)"
                          className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
                        />
                        <select
                          value={docCategory}
                          onChange={(e) => setDocCategory(e.target.value)}
                          className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
                        >
                          {DOC_CATEGORIES.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <input
                          type="file"
                          required
                          accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
                          onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                          className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <input
                          type="text"
                          value={docNotes}
                          onChange={(e) => setDocNotes(e.target.value)}
                          placeholder="Optional note for doctor..."
                          className="min-h-[38px] flex-1 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A]"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setUploadApptId(null)}
                            className="min-h-[38px] rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#475569]"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={uploading || !docFile}
                            className="min-h-[38px] rounded-lg bg-[#1D4ED8] px-4 text-xs font-bold text-white disabled:opacity-60"
                          >
                            {uploading ? "Uploading..." : "Save Document"}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {/* Uploaded Health Documents List */}
                  <div className="p-5">
                    <div className="mb-2.5 flex items-center justify-between text-xs font-bold text-[#0F172A]">
                      <span>Attached Health Documents ({appt.documents.length})</span>
                      <span className="text-[11px] font-medium text-[#64748B]">
                        Doctor views read-only copy
                      </span>
                    </div>

                    {appt.documents.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-3 text-xs text-[#64748B]">
                        No medical documents uploaded for this visit yet.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {appt.documents.map((doc) => (
                          <div
                            key={doc.id}
                            className="flex flex-col gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 sm:flex-row sm:items-center sm:justify-between"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <FileText className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                                <span className="font-bold text-sm text-[#0F172A]">
                                  {doc.title}
                                </span>
                                <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 text-[10px] font-bold text-[#1D4ED8]">
                                  {doc.category}
                                </span>
                                <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#059669]">
                                  Patient: Read &amp; Edit · Doctor: Read-Only
                                </span>
                              </div>
                              <p className="text-xs text-[#64748B]">
                                {doc.fileName} · {formatFileSize(doc.sizeBytes)} ·{" "}
                                {doc.storageProvider === "google_drive" ? "Google Drive" : "Staging Vault"}
                                {doc.notes ? ` · Note: ${doc.notes}` : ""}
                              </p>
                            </div>

                            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void handleViewDocument(doc)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"
                              >
                                View File
                              </button>
                              <button
                                type="button"
                                onClick={() => startEdit(doc)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#BFDBFE] bg-white px-2.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(doc)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Inline Document Editor (Patient Read-Write Only) */}
                    {editingDoc && appt.documents.some((d) => d.id === editingDoc.id) && (
                      <form
                        onSubmit={handleSaveEdit}
                        className="mt-3 space-y-3 rounded-xl border border-[#93C5FD] bg-white p-4 shadow-xs"
                      >
                        <div className="text-xs font-bold text-[#1D4ED8]">
                          Edit Your Health Document ({editingDoc.fileName})
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <input
                            type="text"
                            required
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="min-h-[36px] rounded-lg border border-[#CBD5E1] px-3 text-xs text-[#0F172A]"
                          />
                          <select
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            className="min-h-[36px] rounded-lg border border-[#CBD5E1] px-3 text-xs text-[#0F172A]"
                          >
                            {DOC_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          <input
                            type="file"
                            accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt"
                            onChange={(e) => setEditReplacementFile(e.target.files?.[0] ?? null)}
                            title="Replace file (optional)"
                            className="min-h-[36px] rounded-lg border border-[#CBD5E1] px-2 py-1 text-xs text-[#0F172A]"
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder="Update notes for doctor..."
                            className="min-h-[36px] flex-1 rounded-lg border border-[#CBD5E1] px-3 text-xs text-[#0F172A]"
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingDoc(null)}
                              className="min-h-[36px] rounded-lg border border-[#CBD5E1] px-3 text-xs font-semibold text-[#475569]"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={savingEdit}
                              className="min-h-[36px] rounded-lg bg-[#1D4ED8] px-4 text-xs font-bold text-white"
                            >
                              {savingEdit ? "Saving..." : "Save Changes"}
                            </button>
                          </div>
                        </div>
                      </form>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
