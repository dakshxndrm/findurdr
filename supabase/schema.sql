-- FindUrDr Declarative PostgreSQL Schema for Supabase (v2 Compliance)
-- Doctors only (no standalone clinics/hospitals). Only googlePlaceId is persisted from Google.

DO $$ BEGIN
  CREATE TYPE "VerificationStatus" AS ENUM (
    'IMA_VERIFIED',
    'NMC_VERIFIED',
    'HOSPITAL_LISTED',
    'SELF_CLAIMED',
    'GOOGLE_ONLY',
    'UNVERIFIED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TYPE "VerificationStatus" ADD VALUE IF NOT EXISTS 'IMA_VERIFIED';
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "Doctor" (
  "id" TEXT PRIMARY KEY,
  "slug" TEXT NOT NULL UNIQUE,
  "fullName" TEXT NOT NULL,
  "normalizedName" TEXT NOT NULL,
  "city" TEXT NOT NULL,
  "locality" TEXT,
  "address" TEXT,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "phone" TEXT,
  "email" TEXT,
  "websiteUrl" TEXT,
  "bookingUrl" TEXT,
  "googlePlaceId" TEXT UNIQUE,
  "matchConfidence" DOUBLE PRECISION,
  "osmId" TEXT,
  "imaNumber" TEXT UNIQUE,
  "imaBranch" TEXT,
  "nmcRegNo" TEXT,
  "councilName" TEXT,
  "abdmHprId" TEXT,
  "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "verifiedAt" TIMESTAMPTZ,
  "primarySpecialty" TEXT,
  "specialtyConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "subSpecialtiesJson" TEXT NOT NULL DEFAULT '[]',
  "qualificationsJson" TEXT NOT NULL DEFAULT '[]',
  "yearsExperience" INTEGER,
  "consultationFee" TEXT,
  "practiceType" TEXT NOT NULL DEFAULT 'clinic',
  "telehealthAvailable" BOOLEAN NOT NULL DEFAULT FALSE,
  "languages" TEXT DEFAULT '["Hindi","English"]',
  "bio" TEXT,
  "clinicName" TEXT,
  "openingHoursJson" TEXT NOT NULL DEFAULT '{}',
  "dataSourcesJson" TEXT NOT NULL DEFAULT '[]',
  "mergedFromIdsJson" TEXT NOT NULL DEFAULT '[]',
  "profileCompleteness" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "claimedByDoctor" BOOLEAN NOT NULL DEFAULT FALSE,
  "optedOut" BOOLEAN NOT NULL DEFAULT FALSE,
  "isSampleData" BOOLEAN NOT NULL DEFAULT FALSE,
  "lastVerifiedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "Doctor_city_primarySpecialty_idx" ON "Doctor"("city", "primarySpecialty");
CREATE INDEX IF NOT EXISTS "Doctor_normalizedName_city_idx" ON "Doctor"("normalizedName", "city");
CREATE INDEX IF NOT EXISTS "Doctor_city_locality_idx" ON "Doctor"("city", "locality");

CREATE TABLE IF NOT EXISTS "DoctorPrivateContact" (
  "doctorId" TEXT PRIMARY KEY REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "personalMobile" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'ima_rajasthan',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "OpdSlot" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "dayOfWeek" INTEGER NOT NULL,
  "startMin" INTEGER NOT NULL,
  "endMin" INTEGER NOT NULL,
  "source" TEXT NOT NULL,
  "verifiedAt" TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS "FieldEvidence" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "field" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceUrl" TEXT,
  "confidence" DOUBLE PRECISION NOT NULL,
  "capturedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "Review" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "authorName" TEXT NOT NULL,
  "rating" DOUBLE PRECISION NOT NULL,
  "text" TEXT NOT NULL,
  "publishedAt" TEXT,
  "source" TEXT NOT NULL,
  "sourceUrl" TEXT,
  "externalId" TEXT,
  "language" TEXT NOT NULL DEFAULT 'en',
  "analyzedAt" TIMESTAMPTZ,
  "extractedTagsJson" TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS "PatientFeedback" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "conditionTagsJson" TEXT NOT NULL DEFAULT '[]',
  "rating" INTEGER NOT NULL CHECK ("rating" BETWEEN 1 AND 5),
  "careSignalsJson" TEXT NOT NULL DEFAULT '[]',
  "comment" TEXT,
  "deviceHash" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "PatientFeedback_doctorId_status_idx" ON "PatientFeedback"("doctorId", "status");

CREATE TABLE IF NOT EXISTS "DoctorCapability" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "tag" TEXT NOT NULL,
  "tagType" TEXT NOT NULL DEFAULT 'condition',
  "mentionCount" INTEGER NOT NULL,
  "positiveCount" INTEGER NOT NULL,
  "negativeCount" INTEGER NOT NULL,
  "confidence" DOUBLE PRECISION NOT NULL,
  UNIQUE ("doctorId", "tag")
);

CREATE TABLE IF NOT EXISTS "CapabilityEvidence" (
  "id" TEXT PRIMARY KEY,
  "capabilityId" TEXT NOT NULL REFERENCES "DoctorCapability"("id") ON DELETE CASCADE,
  "reviewId" TEXT NOT NULL REFERENCES "Review"("id") ON DELETE CASCADE,
  "quote" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "DoctorImage" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "url" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "caption" TEXT
);

CREATE TABLE IF NOT EXISTS "DoctorScore" (
  "doctorId" TEXT PRIMARY KEY REFERENCES "Doctor"("id") ON DELETE CASCADE,
  "capabilityScore" DOUBLE PRECISION,
  "trustScore" DOUBLE PRECISION NOT NULL,
  "transparencyScore" DOUBLE PRECISION NOT NULL,
  "availabilityScore" DOUBLE PRECISION NOT NULL,
  "computedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "ReviewQueue" (
  "id" TEXT PRIMARY KEY,
  "doctorId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "note" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "OptOutRegistry" (
  "id" TEXT PRIMARY KEY,
  "nmcRegHash" TEXT UNIQUE,
  "phoneHash" TEXT UNIQUE,
  "reason" TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "CitySearchCache" (
  "id" TEXT PRIMARY KEY,
  "city" TEXT NOT NULL,
  "specialty" TEXT NOT NULL,
  "sourceUsed" TEXT NOT NULL,
  "resultCount" INTEGER NOT NULL DEFAULT 0,
  "fetchedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE ("city", "specialty")
);

CREATE TABLE IF NOT EXISTS "OtpChallenge" (
  "challengeKey" TEXT PRIMARY KEY,
  "codeHash" TEXT NOT NULL,
  "nmcRegNo" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "purpose" TEXT NOT NULL DEFAULT 'claim',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "PipelineRun" (
  "id" TEXT PRIMARY KEY,
  "city" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "inCount" INTEGER NOT NULL DEFAULT 0,
  "outCount" INTEGER NOT NULL DEFAULT 0,
  "skippedCount" INTEGER NOT NULL DEFAULT 0,
  "flaggedCount" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  "startedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "finishedAt" TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS "ApiUsage" (
  "date" TEXT NOT NULL,
  "api" TEXT NOT NULL,
  "calls" INTEGER NOT NULL DEFAULT 0,
  "estCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
  PRIMARY KEY ("date", "api")
);

CREATE TABLE IF NOT EXISTS "Appointment" (
  "id" TEXT PRIMARY KEY,
  "patientUid" TEXT NOT NULL,
  "patientName" TEXT NOT NULL,
  "patientEmail" TEXT NOT NULL,
  "patientPhone" TEXT,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"(id) ON DELETE CASCADE,
  "visitDate" TEXT NOT NULL,
  "visitSlot" TEXT NOT NULL,
  "reason" TEXT,
  "clinicAddressSnapshot" TEXT,
  "mapsUrlSnapshot" TEXT,
  "status" TEXT NOT NULL DEFAULT 'BOOKED',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "Appointment_patient_idx" ON "Appointment"("patientUid", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Appointment_doctor_idx" ON "Appointment"("doctorId", "visitDate");

CREATE TABLE IF NOT EXISTS "HealthDocument" (
  "id" TEXT PRIMARY KEY,
  "appointmentId" TEXT NOT NULL REFERENCES "Appointment"(id) ON DELETE CASCADE,
  "patientUid" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL REFERENCES "Doctor"(id) ON DELETE CASCADE,
  "title" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'Lab Report',
  "fileName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "notes" TEXT,
  "storageProvider" TEXT NOT NULL DEFAULT 'staged_db',
  "driveFileId" TEXT,
  "driveWebViewLink" TEXT,
  "fileDataBase64" TEXT,
  "patientAccess" TEXT NOT NULL DEFAULT 'read_write',
  "doctorAccess" TEXT NOT NULL DEFAULT 'read_only',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS "HealthDocument_appt_idx" ON "HealthDocument"("appointmentId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "HealthDocument_patient_idx" ON "HealthDocument"("patientUid");
