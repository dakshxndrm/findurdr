# Health Documents Storage & Cloud Migration Plan

## Overview
Patients who sign in or register on **FindUrDr.** can book an OPD visit with a doctor and upload medical records (lab reports, prescriptions, X-rays/MRI scans, discharge summaries). Strict role-based permissions apply from day one:

- **Patient (Uploader):** `read_write` — View, download, rename/edit notes, replace the file, or delete it at any time.
- **Booked Doctor:** `read_only` — Can view and download documents **only** for appointments booked specifically with that doctor (`Appointment."doctorId" = doctor.id`). Doctors cannot edit, overwrite, or delete patient records.

---

## Phase 1 (Current): Google Drive + PostgreSQL Metadata Vault
Implemented in `src/lib/document-storage.ts` and `src/lib/appointments-db.ts`:

1. **Google Drive Service Account Integration:**
   - Configure `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON` and `GOOGLE_DRIVE_FOLDER_ID` in `.env`.
   - Uploads go directly via Google Drive v3 multipart API (`https://www.googleapis.com/upload/drive/v3/files`).
   - Drive ACL permissions are applied automatically:
     - Patient email -> `role: "writer"` (view + edit access)
     - Booked doctor's verified clinic email -> `role: "reader"` (strict read-only)
2. **Database Metadata & Graceful Staging Fallback:**
   - The `HealthDocument` table in PostgreSQL tracks `appointmentId`, `patientUid`, `doctorId`, `storageProvider` (`'google_drive' | 'staged_db'`), `driveFileId`, `driveWebViewLink`, `patientAccess` (`'read_write'`), and `doctorAccess` (`'read_only'`).
   - When Google Drive credentials are not yet set in a local/dev environment, files are safely staged in PostgreSQL (`staged_db`) using the exact same RBAC API routes (`/api/documents`, `/api/documents/[id]`) so every patient and doctor permission rule still holds end-to-end.

---

## Phase 2 (Planned): Dedicated Cloud Object Storage Server
When scaling beyond Google Drive quotas or migrating to regional healthcare compliance hosting (DPDP Act / ABDM):

1. **Object Storage Backend (`S3` / `Google Cloud Storage` / `Supabase Private Bucket`):**
   - Replace `storeHealthDocument()` internals behind the existing `DocumentStorageResult` interface in `src/lib/document-storage.ts`—zero UI or appointment database schema breaking changes needed (`storageProvider = 'cloud_server'`).
   - Store encrypted objects under private keys: `patients/{patientUid}/appointments/{appointmentId}/{docId}/{sanitizedFileName}`.
   - Keep the bucket 100% private; serve downloads via short-lived (60-second) signed URLs minted by `/api/documents/[id]` only after checking `patientUid` or booked `doctorId`.
2. **Security & Compliance Hardening:**
   - **Envelope Encryption (KMS):** Encrypt files at rest with per-tenant/per-patient KMS keys.
   - **Malware Scanning:** Async antivirus scan (e.g., ClamAV worker) before marking a document `READY_FOR_DOCTOR`.
   - **Immutable Audit Trail:** Log every patient edit/delete and every doctor read/download event in a `DocumentAccessLog` table for DPDP compliance.
   - **Automated Retention & Erasure:** Allow patients to export all documents or trigger instant crypto-shredding on account removal.
3. **Migration Script Strategy:**
   - Batch worker iterates `SELECT * FROM "HealthDocument" WHERE "storageProvider" IN ('google_drive', 'staged_db')`, downloads bytes, uploads to Phase 2 cloud bucket, sets `cloudObjectKey`, verifies SHA-256 checksum, and updates `storageProvider = 'cloud_server'`.
