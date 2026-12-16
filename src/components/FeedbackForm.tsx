"use client";

import { useState } from "react";
import { CheckCircle2, MessageSquarePlus, Star } from "lucide-react";
import { TAXONOMY } from "@/lib/taxonomy";

const CARE_SIGNAL_OPTIONS = [
  { id: "listens_patiently", label: "Listens patiently" },
  { id: "clear_explanation", label: "Clear explanation" },
  { id: "honest_minimal_tests", label: "Honest / minimal tests" },
  { id: "clean_clinic", label: "Clean clinic" },
  { id: "good_follow_up", label: "Good follow-up" },
  { id: "long_wait", label: "Long wait time" },
  { id: "expensive", label: "Expensive" },
];

const QUICK_CONDITIONS = Object.entries(TAXONOMY.conditions)
  .slice(0, 12)
  .map(([key, val]) => ({ key, label: val.label }));

export function FeedbackForm({
  doctorId,
  doctorName,
}: {
  doctorId: string;
  doctorName: string;
}) {
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [conditions, setConditions] = useState<string[]>([]);
  const [signals, setSignals] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [resultMsg, setResultMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggle(list: string[], val: string, setter: (v: string[]) => void) {
    setter(list.includes(val) ? list.filter((x) => x !== val) : [...list, val]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setResultMsg(null);
    try {
      const resp = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doctorId,
          rating,
          conditionTags: conditions,
          careSignals: signals,
          comment: comment.trim(),
          website,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Unable to submit feedback");
      setResultMsg(data.message);
      setComment("");
      setConditions([]);
      setSignals([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit feedback");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-[#0F172A]">
            <MessageSquarePlus className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Did you visit {doctorName}?
          </h3>
          <p className="mt-0.5 text-xs text-[#475569]">
            Share anonymous feedback (no login or phone stored) to help other Kota patients.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="rounded-lg border border-[#1D4ED8] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF]"
        >
          {open ? "Close Form" : "Share Feedback"}
        </button>
      </div>

      {open && (
        <form onSubmit={handleSubmit} className="mt-4 space-y-4 border-t border-[#E2E8F0] pt-4">
          {/* Honeypot */}
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            className="hidden"
            aria-hidden="true"
          />

          <div>
            <label className="block text-xs font-semibold text-[#0F172A]">
              Was the doctor helpful? (1 to 5)
            </label>
            <div className="mt-1.5 flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRating(n)}
                  aria-label={`Rate ${n} stars`}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${
                    rating >= n
                      ? "border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]"
                      : "border-[#E2E8F0] bg-white text-[#475569]"
                  }`}
                >
                  <Star
                    className={`h-3.5 w-3.5 ${rating >= n ? "fill-[#F59E0B] text-[#D97706]" : ""}`}
                    aria-hidden="true"
                  />
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0F172A]">
              What did you consult for?
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {QUICK_CONDITIONS.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => toggle(conditions, c.key, setConditions)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                    conditions.includes(c.key)
                      ? "border-[#1D4ED8] bg-[#1D4ED8] text-white"
                      : "border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F1F5F9]"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0F172A]">Care experience</label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {CARE_SIGNAL_OPTIONS.map((sig) => (
                <button
                  key={sig.id}
                  type="button"
                  onClick={() => toggle(signals, sig.id, setSignals)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                    signals.includes(sig.id)
                      ? "border-[#0F172A] bg-[#0F172A] text-white"
                      : "border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F1F5F9]"
                  }`}
                >
                  {sig.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="fb-comment" className="block text-xs font-semibold text-[#0F172A]">
              Optional short note (max 300 chars, moderated; no phone numbers or personal details)
            </label>
            <textarea
              id="fb-comment"
              maxLength={300}
              rows={2}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="e.g. Explained reports patiently without rushing."
              className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A]"
            />
          </div>

          {error && <p className="text-xs font-semibold text-[#DC2626]">{error}</p>}
          {resultMsg && (
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8]">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {resultMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit Anonymous Feedback"}
          </button>
        </form>
      )}
    </section>
  );
}
