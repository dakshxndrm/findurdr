"use client";

import type { DoctorRecordDTO, RankedDoctor } from "@/lib/ranking";
import { AccessibleModal } from "./AccessibleModal";
import { DoctorProfileDossier } from "./DoctorProfileDossier";

interface DoctorProfileModalProps {
  doctor: DoctorRecordDTO | null;
  onClose: () => void;
  onBook?: (doctor: RankedDoctor) => void;
}

export function DoctorProfileModal({ doctor, onClose, onBook }: DoctorProfileModalProps) {
  return (
    <AccessibleModal
      open={Boolean(doctor)}
      onClose={onClose}
      titleId="doctor-dossier-modal-title"
      closeLabel="Close doctor dossier"
      maxWidthClass="max-w-4xl"
      header={
        doctor ? (
          <div>
            <h2
              id="doctor-dossier-modal-title"
              className="font-display text-lg font-extrabold text-[#0F172A] sm:text-xl"
            >
              Doctor Profile &amp; Clinic Verification
            </h2>
            <p className="text-xs text-[#475569]">
              Verified address, Google Maps location, checkup fee, OPD timings &amp; credentials
            </p>
          </div>
        ) : null
      }
    >
      {doctor && (
        <DoctorProfileDossier
          doctor={doctor}
          onBook={onBook ? () => onBook(doctor as RankedDoctor) : undefined}
        />
      )}
    </AccessibleModal>
  );
}
