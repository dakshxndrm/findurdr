"use client";

import { useState } from "react";
import { CalendarCheck2, Eye, FileText, Lock, ShieldCheck } from "lucide-react";
import type { AppointmentDTO, HealthDocumentDTO } from "@/lib/appointments-db";

export function DoctorPortalVisitsSection() {
  const [nmcRegNo, setNmcRegNo] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpRequested, setOtpRequested] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);

  const [doctorToken, setDoctorToken] = useState<string | null>(null);
  const [doctorName, setDoctorName] = useState<string | null>(null);
  const [appointments, setAppointments] = useState<AppointmentDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/doctor-portal/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_otp", nmcRegNo, phone }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Could not send OTP.");
      setDevOtpHint(data.devOtpHint || null);
      setOtpRequested(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send OTP.");
    } finally {
      setLoading(false);
    }
  }

  async function handleDoctorLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/doctor-portal/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify_login", nmcRegNo, phone, otp }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Verification failed.");
      setDoctorToken(data.doctorToken);
      setDoctorName(data.doctor?.fullName || nmcRegNo);
      setAppointments(data.appointments || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Doctor login failed.");
    } finally {
      setLoading(false);
    }
  }

  async function handleReadOnlyView(doc: HealthDocumentDTO) {
    if (!doctorToken) return;
    if (doc.driveWebViewLink && doc.storageProvider === "google_drive") {
      window.open(doc.driveWebViewLink, "_blank", "noopener,noreferrer");
      return;
    }
    const resp = await fetch(`/api/documents/${encodeURIComponent(doc.id)}`, {
      headers: { "x-doctor-token": doctorToken },
    });
    if (!resp.ok) {
      setError("Could not open document.");
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-extrabold text-[#0F172A]">
            Doctor Appointments &amp; Read-Only Patient Records
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#475569]">
            Verify with your NMC / IMA registration number and clinic phone to view patients booked with your practice and open their shared health documents (strict <strong>read-only access</strong>).
          </p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-[11px] font-bold text-[#1D4ED8]">
          <Lock className="h-3 w-3" aria-hidden="true" />
          Doctor Read-Only Enforcement
        </span>
      </div>

      {error && (
        <div className="mt-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs font-semibold text-[#DC2626]">
          {error}
        </div>
      )}

      {!doctorToken ? (
        <form
          onSubmit={otpRequested ? handleDoctorLogin : handleRequestOtp}
          className="mt-5 grid gap-3 sm:grid-cols-3"
        >
          <input
            type="text"
            required
            value={nmcRegNo}
            onChange={(e) => setNmcRegNo(e.target.value)}
            placeholder="NMC / IMA Reg No. (e.g. RMC-28194)"
            className="min-h-[42px] rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#0F172A]"
          />
          <input
            type="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Clinic phone (+91...)"
            className="min-h-[42px] rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#0F172A]"
          />
          {otpRequested ? (
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={otp}
                onChange={(e) => setOtp(e.target.value)}
                placeholder="6-digit OTP"
                className="min-h-[42px] flex-1 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] px-3 text-xs text-[#0F172A]"
              />
              <button
                type="submit"
                disabled={loading}
                className="min-h-[42px] rounded-xl bg-[#1D4ED8] px-4 text-xs font-bold text-white"
              >
                {loading ? "Checking..." : "View Visits"}
              </button>
            </div>
          ) : (
            <button
              type="submit"
              disabled={loading}
              className="min-h-[42px] rounded-xl bg-[#1D4ED8] px-4 text-xs font-bold text-white hover:bg-[#1E40AF]"
            >
              {loading ? "Sending..." : "Send Verification OTP"}
            </button>
          )}
          {devOtpHint && (
            <p className="sm:col-span-3 rounded-lg border border-[#FDE68A] bg-[#FEF3C7] px-3 py-1.5 text-xs text-[#92400E]">
              Dev test OTP: <strong className="font-mono">{devOtpHint}</strong>
            </p>
          )}
        </form>
      ) : (
        <div className="mt-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#065F46]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Signed in as {doctorName} · Booked Visits ({appointments.length})
            </span>
            <span className="text-[11px]">Documents are read-only; patients control edits/deletions.</span>
          </div>

          {appointments.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-5 text-center text-xs text-[#64748B]">
              No upcoming patient bookings yet for this doctor profile.
            </p>
          ) : (
            <div className="space-y-3">
              {appointments.map((appt) => (
                <div
                  key={appt.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#0F172A]">
                      <CalendarCheck2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                      <span>{appt.patientName}</span>
                      <span className="text-[#64748B]">({appt.patientEmail})</span>
                    </div>
                    <span className="tabular-nums rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                      {appt.visitDate} · {appt.visitSlot}
                    </span>
                  </div>
                  {appt.reason && (
                    <p className="text-xs text-[#475569]">
                      <strong>Reason:</strong> {appt.reason}
                    </p>
                  )}

                  {appt.documents.length > 0 ? (
                    <div className="space-y-1.5 pt-1">
                      {appt.documents.map((doc) => (
                        <div
                          key={doc.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2">
                            <FileText className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                            <span className="font-semibold text-[#0F172A]">{doc.title}</span>
                            <span className="rounded bg-[#F1F5F9] px-1.5 py-0.5 text-[10px] font-semibold text-[#475569]">
                              Read-Only
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleReadOnlyView(doc)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-bold text-[#1D4ED8] hover:bg-[#DBEAFE]"
                          >
                            <Eye className="h-3 w-3" aria-hidden="true" />
                            View Document
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#64748B]">
                      No patient health documents attached to this booking yet.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
