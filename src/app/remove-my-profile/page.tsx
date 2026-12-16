"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";

export default function RemoveMyProfilePage() {
  const [nmcRegNo, setNmcRegNo] = useState("");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [devOtpHint, setDevOtpHint] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSendOtp() {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/opt-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send_otp", nmcRegNo, phone }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to send OTP");
      setDevOtpHint(data.devOtpHint || null);
      setOtpSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send OTP");
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/opt-out", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: otp ? "verify_opt_out" : "request_review",
          nmcRegNo,
          phone,
          otp: otp || undefined,
          reason,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to record opt-out");
      setDoneMsg(data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-10 sm:px-6">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 sm:p-8">
        <h1 className="font-display text-2xl font-extrabold text-[#0F172A] sm:text-3xl">
          Remove My Profile
        </h1>
        <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">
          Honoring India&apos;s DPDP Act principles: verify via OTP sent to your listed clinic phone for immediate removal, or submit for human review.
        </p>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#DC2626]"
          >
            {error}
          </div>
        )}

        {doneMsg ? (
          <div className="mt-6 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-xs text-[#1D4ED8]">
            <div className="flex items-center gap-2 font-bold">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Opt-Out Request Recorded
            </div>
            <p className="mt-1.5 leading-relaxed text-[#0F172A]">{doneMsg}</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label htmlFor="optout-nmc" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                NMC / State Council Registration No.
              </label>
              <input
                id="optout-nmc"
                value={nmcRegNo}
                onChange={(e) => setNmcRegNo(e.target.value)}
                placeholder="e.g. RMC-21401"
                className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>
            <div>
              <label htmlFor="optout-phone" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Phone Number Listed on Profile
              </label>
              <div className="flex gap-2">
                <input
                  id="optout-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91..."
                  className="min-h-[44px] flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={handleSendOtp}
                  disabled={loading || !phone.trim()}
                  className="min-h-[44px] shrink-0 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
                >
                  Send OTP
                </button>
              </div>
            </div>
            {otpSent && (
              <div>
                <label htmlFor="optout-otp" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                  Verification OTP
                </label>
                {devOtpHint && (
                  <p className="mb-1.5 text-xs font-semibold text-[#B45309]">
                    Dev mode OTP hint: <code className="font-mono">{devOtpHint}</code>
                  </p>
                )}
                <input
                  id="optout-otp"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="6-digit OTP for instant removal"
                  className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm focus:border-[#1D4ED8] focus:bg-white"
                />
              </div>
            )}
            <div>
              <label htmlFor="optout-reason" className="mb-1.5 block text-xs font-semibold text-[#0F172A]">
                Reason (Optional)
              </label>
              <input
                id="optout-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Retired / prefer not to be listed"
                className="min-h-[44px] w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm focus:border-[#1D4ED8] focus:bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] w-full rounded-lg bg-[#DC2626] py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#9E2419] disabled:opacity-50"
            >
              {loading
                ? "Processing..."
                : otp.trim()
                  ? "Verify OTP & Remove Permanently"
                  : "Submit Removal Request for Review"}
            </button>
          </form>
        )}

        <div className="mt-6 border-t border-[#E2E8F0] pt-4 text-xs text-[#475569]">
          Want to update your timings or qualifications instead?{" "}
          <Link href="/claim" className="font-semibold text-[#1D4ED8] hover:underline">
            Claim &amp; verify your profile →
          </Link>
        </div>
      </div>
    </div>
  );
}
