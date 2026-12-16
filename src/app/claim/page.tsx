"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, ShieldCheck } from "lucide-react";
import { DoctorPortalVisitsSection } from "@/components/DoctorPortalVisitsSection";
import { TAXONOMY } from "@/lib/taxonomy";

export default function DoctorClaimPage() {
  const [step, setStep] = useState<"otp" | "details" | "done">("otp");
  const [nmcRegNo, setNmcRegNo] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [city, setCity] = useState("Kota, Rajasthan");
  const [locality, setLocality] = useState("Talwandi");
  const [address, setAddress] = useState("");
  const [primarySpecialty, setPrimarySpecialty] = useState("general_medicine");
  const [qualifications, setQualifications] = useState("");
  const [consultationFee, setConsultationFee] = useState("");
  const [opdTimings, setOpdTimings] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [bio, setBio] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_otp", nmcRegNo, phone }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to send OTP");
      setDevOtpHint(data.devOtpHint || null);
      setStep("details");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error sending OTP");
    } finally {
      setLoading(false);
    }
  }

  async function handleClaim(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify_and_claim",
          nmcRegNo,
          phone,
          otp,
          fullName,
          city,
          locality,
          address,
          primarySpecialty,
          qualifications,
          consultationFee,
          opdTimings,
          websiteUrl,
          bio,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Verification failed");
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error verifying OTP");
    } finally {
      setLoading(false);
    }
  }

  const stepIndex = step === "otp" ? 1 : step === "details" ? 2 : 3;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-10 sm:px-6">
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8">
        <h1 className="font-display text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
          Claim &amp; Verify Your Doctor Profile
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
          Verify your NMC or State Medical Council registration and phone number to update OPD timings, fees, qualifications, and clinic address with full audit provenance.
        </p>

        <ol className="mt-5 grid grid-cols-3 gap-2 text-xs font-semibold">
          {[
            { id: 1, label: "1. NMC & Phone" },
            { id: 2, label: "2. Clinic Details" },
            { id: 3, label: "3. Published" },
          ].map((s) => (
            <li
              key={s.id}
              className={`rounded-lg border px-3 py-2 text-center ${
                stepIndex === s.id
                  ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                  : stepIndex > s.id
                    ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                    : "border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]"
              }`}
            >
              {s.label}
            </li>
          ))}
        </ol>

        {error && (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#DC2626]"
          >
            {error}
          </div>
        )}

        {step === "otp" && (
          <form onSubmit={handleSendOtp} className="mt-6 space-y-4">
            <div>
              <label htmlFor="claim-nmc" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                NMC / State Council Registration No. *
              </label>
              <input
                id="claim-nmc"
                required
                value={nmcRegNo}
                onChange={(e) => setNmcRegNo(e.target.value)}
                placeholder="e.g. RMC-21401"
                className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>
            <div>
              <label htmlFor="claim-phone" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Clinic / Personal Phone Number *
              </label>
              <input
                id="claim-phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. +91 98290 12345"
                className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] w-full rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
            >
              {loading ? "Sending OTP..." : "Send Verification OTP"}
            </button>
          </form>
        )}

        {step === "details" && (
          <form onSubmit={handleClaim} className="mt-6 space-y-4">
            <button
              type="button"
              onClick={() => {
                setStep("otp");
                setError(null);
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Change NMC or Phone Number
            </button>

            {devOtpHint && (
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] p-3 text-xs text-[#1D4ED8]">
                <strong>Dev Mock OTP:</strong>{" "}
                <code className="font-mono font-bold">{devOtpHint}</code> (In production, sent via SMS gateway)
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="claim-otp" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  OTP Code *
                </label>
                <input
                  id="claim-otp"
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="6-digit OTP"
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor="claim-name" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Full Name *
                </label>
                <input
                  id="claim-name"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Dr. Full Name"
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="claim-specialty" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Primary Specialty
                </label>
                <select
                  id="claim-specialty"
                  value={primarySpecialty}
                  onChange={(e) => setPrimarySpecialty(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                >
                  {Object.entries(TAXONOMY.specialties).map(([k, s]) => (
                    <option key={k} value={k}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="claim-qual" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Qualifications
                </label>
                <input
                  id="claim-qual"
                  value={qualifications}
                  onChange={(e) => setQualifications(e.target.value)}
                  placeholder="MBBS, MS Ortho"
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label htmlFor="claim-city" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  City
                </label>
                <input
                  id="claim-city"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor="claim-locality" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Locality
                </label>
                <input
                  id="claim-locality"
                  value={locality}
                  onChange={(e) => setLocality(e.target.value)}
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor="claim-fee" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Consultation Fee
                </label>
                <input
                  id="claim-fee"
                  value={consultationFee}
                  onChange={(e) => setConsultationFee(e.target.value)}
                  placeholder="₹500"
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="claim-address" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Clinic / OPD Address
              </label>
              <input
                id="claim-address"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street address, landmark, pin code"
                className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="claim-opd" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  OPD Timings
                </label>
                <input
                  id="claim-opd"
                  value={opdTimings}
                  onChange={(e) => setOpdTimings(e.target.value)}
                  placeholder="Mon-Sat 10:00 AM - 2:00 PM"
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
              <div>
                <label htmlFor="claim-web" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Official Website
                </label>
                <input
                  id="claim-web"
                  type="url"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://..."
                  className="min-h-[42px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
            </div>

            <div>
              <label htmlFor="claim-bio" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Short Bio &amp; Services
              </label>
              <textarea
                id="claim-bio"
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Brief clinical background and key treatments offered..."
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {loading ? "Verifying & Saving..." : "Verify OTP & Publish Profile"}
            </button>
          </form>
        )}

        {step === "done" && (
          <div className="mt-6 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-5 text-sm text-[#1D4ED8]">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              Profile Claimed &amp; Audited
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#0F172A]">
              Your profile is now marked as <strong>SELF_CLAIMED</strong> and logged in{" "}
              <code className="font-mono">FieldEvidence</code>.
            </p>
            <Link
              href="/rankings"
              className="mt-3 inline-block text-xs font-bold text-[#1D4ED8] underline"
            >
              View Specialty Rankings →
            </Link>
          </div>
        )}

        <div className="mt-6 border-t border-[#E2E8F0] pt-4 text-xs text-[#475569]">
          Need to remove a listing?{" "}
          <Link href="/remove-my-profile" className="font-semibold text-[#DC2626] hover:underline">
            Request profile opt-out / removal →
          </Link>
        </div>
      </div>

      <DoctorPortalVisitsSection />
    </div>
  );
}
