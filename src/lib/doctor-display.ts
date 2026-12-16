import type { DoctorRecordDTO } from "@/lib/ranking";

/**
 * Typical local OPD checkup fee ranges (INR) shown ONLY as a clearly marked
 * specialty/city estimate when an individual doctor's confirmed clinic fee is N/A.
 */
const SPECIALTY_TYPICAL_FEE_RANGES: Record<string, string> = {
  general_medicine: "Typ. ₹300–₹600 in Kota",
  general_physician: "Typ. ₹300–₹600 in Kota",
  pediatrics: "Typ. ₹400–₹700 in Kota",
  orthopedics: "Typ. ₹500–₹900 in Kota",
  cardiology: "Typ. ₹600–₹1,200 in Kota",
  neurology: "Typ. ₹600–₹1,200 in Kota",
  gynecology: "Typ. ₹400–₹800 in Kota",
  obstetrics: "Typ. ₹400–₹800 in Kota",
  dermatology: "Typ. ₹400–₹800 in Kota",
  ent: "Typ. ₹400–₹700 in Kota",
  ophthalmology: "Typ. ₹300–₹700 in Kota",
  psychiatry: "Typ. ₹600–₹1,000 in Kota",
  gastroenterology: "Typ. ₹600–₹1,100 in Kota",
  general_surgery: "Typ. ₹500–₹900 in Kota",
  dentistry: "Typ. ₹300–₹600 in Kota",
  urology: "Typ. ₹500–₹1,000 in Kota",
  pulmonology: "Typ. ₹500–₹900 in Kota",
  nephrology: "Typ. ₹600–₹1,100 in Kota",
  endocrinology: "Typ. ₹500–₹1,000 in Kota",
};

export interface FormattedFeeInfo {
  display: string;
  rangeHint: string | null;
  isConfirmed: boolean;
}

export function formatConsultationFee(
  doctor: Pick<DoctorRecordDTO, "consultationFee" | "specialtyKey" | "city">
): FormattedFeeInfo {
  const raw = (doctor.consultationFee ?? "").trim();
  const isPlaceholder =
    !raw ||
    /^(n\/?a|not listed|contact clinic|unavailable|unknown|-+)$/i.test(raw);

  if (!isPlaceholder) {
    return {
      display: raw,
      rangeHint: null,
      isConfirmed: true,
    };
  }

  const key = (doctor.specialtyKey ?? "general_medicine").toLowerCase();
  const cityLabel = doctor.city?.split(",")[0]?.trim() || "local clinic";
  const rangeBase =
    SPECIALTY_TYPICAL_FEE_RANGES[key] ??
    `Typ. ₹400–₹800 in ${cityLabel}`;

  return {
    display: "N/A",
    rangeHint: rangeBase,
    isConfirmed: false,
  };
}

/**
 * Strips scraped marketing copy, contact labels, or repeated degree lists from raw addresses
 * while preserving real clinic names, street numbers, sectors, landmarks, and pin codes.
 */
function cleanRawAddressText(raw: string | null | undefined, doctorName?: string): string {
  if (!raw) return "";
  let text = raw.replace(/\s+/g, " ").trim();

  // Drop marketing prefixes that occasionally get captured from clinic web pages
  const cutPatterns = [
    /Trusted by [\d,+]+ Patients.*?(?:Book Appointment|Priority)/i,
    /Book Appointment.*?(?:Expert Surgical Care|Your Health, Our Priority)/i,
    /OPEN\s*24[×x]7\s*OPEN\s*\*?/i,
    /CALL FOR BOOKING.*$/i,
    /\(\s*confirm latest\s*\)/gi,
  ];
  for (const pat of cutPatterns) {
    text = text.replace(pat, " ");
  }

  // Strip repeated leading doctor name if present at start of address string
  if (doctorName) {
    const cleanName = doctorName.replace(/^Dr\.?\s*/i, "").trim();
    if (cleanName.length >= 4) {
      const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      text = text.replace(
        new RegExp(`^(?:Dr\\.?\\s*)?${escaped}(?:\\s+(?:MBBS|MD|MS|DNB|DM|MCh|BDS|MDS|Orthopedics?|Neurologist|Cardiologist|Pediatrician|Dermatologist|Ophthalmologist|Plastic Surgeon|General & Abdomen Surgery Specialist)[^,\\d]*)*`, "i"),
        ""
      );
    }
  }

  // Trim dangling phone/timing clauses left by directory scrapes
  text = text.replace(/^(?:com\s*&\s*,\s*|,\s*)/i, "");
  text = text.replace(/\bPhone\s*[:.]?\s*\+?\d[\d\s-]{6,}/gi, "");
  text = text.replace(/\bTiming\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun).*$/i, "");
  text = text.replace(/\bDirections Since \d{4}.*$/i, "");
  text = text.replace(/\s{2,}/g, " ").replace(/^[,\s·-]+|[,\s·-]+$/g, "").trim();

  return text;
}

export interface FormattedLocationInfo {
  venueName: string | null;
  streetAddress: string;
  hasExactAddress: boolean;
  mapsUrl: string;
}

export function buildDynamicGoogleMapsUrl(params: {
  googleMapsUrl?: string | null;
  googlePlaceId?: string | null;
  venueName?: string | null;
  address?: string | null;
  locality?: string | null;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  doctorName?: string | null;
}): string {
  if (params.googleMapsUrl && /^https?:\/\//i.test(params.googleMapsUrl)) {
    return params.googleMapsUrl;
  }
  if (params.googlePlaceId) {
    return `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(params.googlePlaceId)}`;
  }

  const queryParts = [
    params.venueName,
    params.address && params.address !== "N/A" ? params.address : null,
    params.locality,
    params.city,
  ]
    .map((p) => (p ?? "").trim())
    .filter(Boolean);

  // Deduplicate exact repeated locality/city segments
  const uniqueParts: string[] = [];
  for (const part of queryParts) {
    if (!uniqueParts.some((existing) => existing.toLowerCase().includes(part.toLowerCase()))) {
      uniqueParts.push(part);
    }
  }

  const query =
    uniqueParts.length > 0
      ? uniqueParts.join(", ")
      : [params.doctorName, params.city || "Kota, Rajasthan"].filter(Boolean).join(", ");

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function formatDoctorLocation(
  doctor: Pick<
    DoctorRecordDTO,
    | "name"
    | "clinicName"
    | "hospital"
    | "address"
    | "locality"
    | "city"
    | "googleMapsUrl"
    | "googlePlaceId"
    | "latitude"
    | "longitude"
  >
): FormattedLocationInfo {
  const venueName =
    doctor.hospital?.name?.trim() || doctor.clinicName?.trim() || null;

  const cleanedAddress = cleanRawAddressText(doctor.address, doctor.name);
  const locality = (doctor.locality ?? "").trim();
  const city = (doctor.city ?? "").trim();

  // Check if cleanedAddress contains something beyond just city name
  const onlyCity =
    !cleanedAddress ||
    cleanedAddress.toLowerCase() === city.toLowerCase() ||
    cleanedAddress.toLowerCase() === city.split(",")[0]?.trim().toLowerCase();

  let streetAddress = cleanedAddress;
  if (onlyCity) {
    const fallbackParts = [locality, city].filter(Boolean);
    streetAddress = fallbackParts.length > 0 ? fallbackParts.join(", ") : "N/A";
  } else if (locality && !cleanedAddress.toLowerCase().includes(locality.toLowerCase())) {
    streetAddress = `${cleanedAddress}, ${locality}`;
  }

  const hasExactAddress = streetAddress !== "N/A" && !onlyCity;

  const mapsUrl = buildDynamicGoogleMapsUrl({
    googleMapsUrl: doctor.googleMapsUrl,
    googlePlaceId: doctor.googlePlaceId,
    venueName,
    address: streetAddress,
    locality: doctor.locality,
    city: doctor.city,
    latitude: doctor.latitude,
    longitude: doctor.longitude,
    doctorName: doctor.name,
  });

  return {
    venueName,
    streetAddress,
    hasExactAddress,
    mapsUrl,
  };
}
