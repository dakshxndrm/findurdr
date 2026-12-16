"use client";

import { useState } from "react";
import { Check, Lock, X } from "lucide-react";

interface QueueItem {
  id: string;
  doctorId: string;
  reason: string;
  status: string;
  note: string | null;
  createdAt: string;
  doctor: {
    fullName: string;
    city: string;
    primarySpecialty: string | null;
    verificationStatus: string;
  } | null;
}

interface PendingFeedbackItem {
  id: string;
  doctorId: string;
  rating: number;
  comment: string | null;
  status: string;
  createdAt: string;
  fullName: string | null;
}

type StatusFilter = "ALL" | "PENDING" | "APPROVED" | "REJECTED";

export default function AdminReviewPage() {
  const [password, setPassword] = useState("");
  const [items, setItems] = useState<QueueItem[]>([]);
  const [pendingFeedback, setPendingFeedback] = useState<PendingFeedbackItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [error, setError] = useState<string | null>(null);

  async function loadQueue(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/admin/review", {
        headers: { "x-admin-password": password },
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || "Unauthorized");
        return;
      }
      setItems(data.items || []);
      setPendingFeedback(data.pendingFeedback || []);
      setLoaded(true);
    } catch {
      setError("Network error while loading review queue.");
    } finally {
      setLoading(false);
    }
  }

  async function handleAction(
    id: string,
    status: "APPROVED" | "REJECTED",
    type: "queue" | "feedback" = "queue"
  ) {
    setBusyId(id);
    setError(null);
    try {
      const resp = await fetch("/api/admin/review", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-admin-password": password,
        },
        body: JSON.stringify({ id, type, status }),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        setError(data.error || "Failed to update review item.");
        return;
      }
      if (type === "feedback") {
        setPendingFeedback((prev) => prev.filter((fb) => fb.id !== id));
      } else {
        setItems((prev) =>
          prev.map((it) => (it.id === id ? { ...it, status } : it))
        );
      }
    } finally {
      setBusyId(null);
    }
  }

  const filteredItems =
    statusFilter === "ALL" ? items : items.filter((it) => it.status === statusFilter);

  return (
    <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 sm:p-8">
        <div className="flex items-center gap-2.5">
          <Lock className="h-5 w-5 text-[#1D4ED8]" aria-hidden="true" />
          <h1 className="font-display text-2xl font-extrabold text-[#0F172A]">
            Admin Review Queue
          </h1>
        </div>
        <p className="mt-1 text-xs text-[#475569]">
          Human-in-the-loop verification and patient feedback moderation.
        </p>

        {!loaded ? (
          <form onSubmit={loadQueue} className="mt-5 flex flex-col gap-3 sm:flex-row">
            <label htmlFor="admin-password" className="sr-only">
              Admin review password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter ADMIN_REVIEW_PASSWORD from .env"
              className="min-h-[44px] flex-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-sm focus:border-[#1D4ED8] focus:bg-white"
            />
            <button
              type="submit"
              disabled={loading}
              className="min-h-[44px] rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
            >
              {loading ? "Unlocking..." : "Unlock Queue"}
            </button>
          </form>
        ) : (
          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter queue status">
              {(["ALL", "PENDING", "APPROVED", "REJECTED"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab}
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    statusFilter === tab
                      ? "bg-[#1D4ED8] text-white"
                      : "bg-[#F1F5F9] text-[#475569] hover:text-[#0F172A]"
                  }`}
                >
                  {tab} ({tab === "ALL" ? items.length : items.filter((i) => i.status === tab).length})
                </button>
              ))}
            </div>

            {filteredItems.length === 0 ? (
              <p className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-sm text-[#475569]">
                No items in this view.
              </p>
            ) : (
              <div className="space-y-3">
                {filteredItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-[#E2E8F0] p-4 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-[#0F172A]">
                          {item.doctor?.fullName || item.doctorId}
                        </span>
                        <span className="rounded bg-[#F1F5F9] px-2 py-0.5 text-xs font-semibold text-[#0F172A]">
                          {item.reason}
                        </span>
                        <span className="rounded bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                          {item.status}
                        </span>
                      </div>
                      {item.note && (
                        <p className="mt-1 text-xs text-[#475569]">{item.note}</p>
                      )}
                    </div>
                    {item.status === "PENDING" && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => handleAction(item.id, "APPROVED")}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => handleAction(item.id, "REJECTED")}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#9E2419] disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Pending Patient Feedback Moderation */}
            <div className="mt-8 border-t border-[#E2E8F0] pt-6">
              <h2 className="font-display text-lg font-extrabold text-[#0F172A]">
                Pending Patient Comments ({pendingFeedback.length})
              </h2>
              {pendingFeedback.length === 0 ? (
                <p className="mt-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-sm text-[#475569]">
                  No written patient feedback awaiting moderation.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {pendingFeedback.map((fb) => (
                    <div
                      key={fb.id}
                      className="flex flex-col justify-between gap-3 rounded-xl border border-[#E2E8F0] p-4 sm:flex-row sm:items-center"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-[#0F172A]">
                            {fb.fullName || fb.doctorId}
                          </span>
                          <span className="rounded border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 text-xs font-semibold text-[#92400E]">
                            ★ {fb.rating}/5
                          </span>
                        </div>
                        {fb.comment && (
                          <p className="mt-1 text-xs text-[#475569]">&ldquo;{fb.comment}&rdquo;</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === fb.id}
                          onClick={() => handleAction(fb.id, "APPROVED", "feedback")}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                        </button>
                        <button
                          type="button"
                          disabled={busyId === fb.id}
                          onClick={() => handleAction(fb.id, "REJECTED", "feedback")}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#9E2419] disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="mt-3 text-xs font-semibold text-[#DC2626]">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
