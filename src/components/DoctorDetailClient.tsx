"use client";

import { useState } from "react";
import type { DoctorRecordDTO, RankedDoctor } from "@/lib/ranking";
import { DoctorProfileDossier } from "@/components/DoctorProfileDossier";
import { BookVisitModal } from "@/components/BookVisitModal";

export function DoctorDetailClient({ doctor }: { doctor: DoctorRecordDTO }) {
  const [bookingOpen, setBookingOpen] = useState(false);

  return (
    <>
      <DoctorProfileDossier
        doctor={doctor}
        onBook={() => setBookingOpen(true)}
      />
      <BookVisitModal
        doctor={bookingOpen ? (doctor as RankedDoctor) : null}
        onClose={() => setBookingOpen(false)}
      />
    </>
  );
}
