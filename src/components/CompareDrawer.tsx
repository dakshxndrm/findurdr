"use client";

import { useState } from "react";
import { Bookmark, CheckCircle2, Columns2, MapPin, Star, X } from "lucide-react";
import type { RankedDoctor } from "@/lib/ranking";
import { AccessibleModal } from "./AccessibleModal";

interface CompareDrawerProps {
  compareList: RankedDoctor[];
  savedList: RankedDoctor[];
  onInspectDoctor?: (doctor: RankedDoctor) => void;
  onRemoveCompare: (id: string) => void;
  onRemoveSaved: (id: string) => void;
  onClearCompare: () => void;
}

export function CompareDrawer({
  compareList,
  savedList,
  onInspectDoctor,
  onRemoveCompare,
  onRemoveSaved,
  onClearCompare,
}: CompareDrawerProps) {
  const [openModal, setOpenModal] = useState(false);

  if (compareList.length === 0 && savedList.length === 0) return null;

  return (
    <>
      <aside
        aria-label="Compare and saved doctors"
        className="fixed bottom-4 left-1/2 z-40 w-[94%] max-w-4xl -translate-x-1/2 rounded-xl border border-[#1E40AF] bg-[#1D4ED8] px-4 py-3 text-white shadow-xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {compareList.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-bold text-[#A7D7C5]">
                  <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Compare ({compareList.length}/3):
                </span>
                {compareList.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1 rounded-md bg-[#1E40AF] px-2.5 py-1 text-xs"
                  >
                    {onInspectDoctor ? (
                      <button
                        type="button"
                        onClick={() => onInspectDoctor(d)}
                        className="hover:text-[#FBBF24] hover:underline"
                      >
                        {d.name}
                      </button>
                    ) : (
                      <span>{d.name}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveCompare(d.id)}
                      aria-label={`Remove ${d.name} from compare`}
                      className="rounded p-0.5 text-[#A7D7C5] hover:text-white"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {savedList.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 font-bold text-[#FBBF24]">
                  <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
                  Saved ({savedList.length}):
                </span>
                {savedList.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1 rounded-md bg-[#1E40AF] px-2.5 py-1 text-xs"
                  >
                    {onInspectDoctor ? (
                      <button
                        type="button"
                        onClick={() => onInspectDoctor(d)}
                        className="hover:text-[#FBBF24] hover:underline"
                      >
                        {d.name}
                      </button>
                    ) : (
                      <span>{d.name}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveSaved(d.id)}
                      aria-label={`Remove ${d.name} from saved`}
                      className="rounded p-0.5 text-[#A7D7C5] hover:text-white"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            {compareList.length >= 2 && (
              <button
                type="button"
                onClick={() => setOpenModal(true)}
                className="min-h-[36px] rounded-lg bg-[#FBBF24] px-3.5 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#F59E0B]"
              >
                Compare Side-by-Side
              </button>
            )}
            {compareList.length > 0 && (
              <button
                type="button"
                onClick={onClearCompare}
                className="min-h-[36px] rounded-lg border border-white/25 px-3 py-1.5 text-xs font-medium text-[#E4EFEA] hover:bg-white/10"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </aside>

      <AccessibleModal
        open={openModal && compareList.length >= 2}
        onClose={() => setOpenModal(false)}
        titleId="compare-doctors-modal-title"
        closeLabel="Close comparison"
        maxWidthClass="max-w-5xl"
        header={
          <h2
            id="compare-doctors-modal-title"
            className="font-display text-lg font-extrabold text-[#0F172A]"
          >
            Side-by-Side Doctor Comparison
          </h2>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0]">
                <th className="py-3 pr-4 font-bold text-[#475569]">Attribute</th>
                {compareList.map((d) => (
                  <th key={d.id} className="px-3 py-3 font-bold text-[#0F172A]">
                    <div className="font-display text-sm">{d.name}</div>
                    <div className="text-xs font-semibold text-[#1D4ED8]">
                      {d.primarySpecialty}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Verification</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3">
                    <span className="inline-flex items-center gap-1 font-semibold text-[#0F172A]">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                      {(d.verificationStatus || "UNVERIFIED").replace(/_/g, " ")}
                    </span>
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Qualifications</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3 text-[#0F172A]">
                    {d.qualifications || "Not listed"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Rating &amp; Trust</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3">
                    <span className="tabular-nums inline-flex items-center gap-1 font-bold text-[#0F172A]">
                      <Star className="h-3.5 w-3.5 fill-[#F59E0B] text-[#D97706]" aria-hidden="true" />
                      {d.rating > 0 ? `${d.rating.toFixed(1)} (${d.reviewCount})` : "No reviews"}
                    </span>
                    <div className="tabular-nums text-xs text-[#475569]">
                      Trust Score: {d.scores.trust}/100
                    </div>
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Address &amp; Locality</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3 text-[#0F172A]">
                    <div className="inline-flex items-start gap-1">
                      <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                      <span>{d.address}</span>
                    </div>
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Fee &amp; OPD Hours</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3 text-[#0F172A]">
                    <div className="tabular-nums font-medium">{d.consultationFee || "Contact clinic"}</div>
                    <div className="text-xs text-[#475569]">
                      {d.openingHours.morning || d.openingHours.weekdayText?.[0] || "Confirm by phone"}
                    </div>
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Affiliated Hospital</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3 text-[#0F172A]">
                    {d.hospital?.name || "Independent Clinic"}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="py-3 pr-4 font-semibold text-[#475569]">Review Capabilities</td>
                {compareList.map((d) => (
                  <td key={d.id} className="px-3 py-3 text-[#0F172A]">
                    {d.capabilities.length > 0
                      ? d.capabilities.slice(0, 3).map((c) => c.conditionOrProcedure).join(", ")
                      : "Cold-start (< 5 reviews)"}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </AccessibleModal>
    </>
  );
}
