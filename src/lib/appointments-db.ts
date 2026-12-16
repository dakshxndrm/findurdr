import crypto from "node:crypto";
import { buildDynamicGoogleMapsUrl } from "@/lib/doctor-display";
import {
  deleteFromGoogleDrive,
  downloadFromGoogleDrive,
  storeHealthDocument,
} from "@/lib/document-storage";
import { getPool } from "@/lib/supabase-db";
import { getSpecialtyLabel } from "@/lib/taxonomy";

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureAppointmentTables(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = (async () => {
      const pool = getPool();
      await pool.query(`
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
      `);
    })().catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

export interface HealthDocumentDTO {
  id: string;
  appointmentId: string;
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  notes: string | null;
  storageProvider: "google_drive" | "staged_db";
  driveWebViewLink: string | null;
  patientAccess: "read_write";
  doctorAccess: "read_only";
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AppointmentDTO {
  id: string;
  patientUid: string;
  patientName: string;
  patientEmail: string;
  patientPhone: string | null;
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  doctorPhone: string | null;
  clinicName: string | null;
  clinicAddress: string;
  consultationFee: string | null;
  mapsUrl: string;
  visitDate: string;
  visitSlot: string;
  reason: string | null;
  status: string;
  createdAt: string;
  documents: HealthDocumentDTO[];
}

interface AppointmentJoinedRow {
  id: string;
  patientUid: string;
  patientName: string;
  patientEmail: string;
  patientPhone: string | null;
  doctorId: string;
  visitDate: string;
  visitSlot: string;
  reason: string | null;
  clinicAddressSnapshot: string | null;
  mapsUrlSnapshot: string | null;
  status: string;
  createdAt: Date | string;
  docFullName: string;
  docSpecialty: string | null;
  docPhone: string | null;
  docClinicName: string | null;
  docAddress: string | null;
  docLocality: string | null;
  docCity: string;
  docFee: string | null;
  docPlaceId: string | null;
}

interface DocRow {
  id: string;
  appointmentId: string;
  patientUid: string;
  doctorId: string;
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  notes: string | null;
  storageProvider: "google_drive" | "staged_db";
  driveFileId: string | null;
  driveWebViewLink: string | null;
  fileDataBase64: string | null;
  patientAccess: string;
  doctorAccess: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

function mapDocDto(row: DocRow, role: "patient" | "doctor"): HealthDocumentDTO {
  return {
    id: row.id,
    appointmentId: row.appointmentId,
    title: row.title,
    category: row.category,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    notes: row.notes,
    storageProvider: row.storageProvider,
    driveWebViewLink: row.driveWebViewLink,
    patientAccess: "read_write",
    doctorAccess: "read_only",
    canEdit: role === "patient",
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    updatedAt:
      row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
  };
}

function mapAppointmentDto(
  row: AppointmentJoinedRow,
  docs: HealthDocumentDTO[]
): AppointmentDTO {
  const clinicAddress =
    row.clinicAddressSnapshot ||
    [row.docClinicName, row.docAddress, row.docLocality, row.docCity].filter(Boolean).join(", ") ||
    "N/A";

  const mapsUrl =
    row.mapsUrlSnapshot ||
    buildDynamicGoogleMapsUrl({
      googlePlaceId: row.docPlaceId,
      venueName: row.docClinicName,
      address: row.docAddress,
      locality: row.docLocality,
      city: row.docCity,
      doctorName: row.docFullName,
    });

  return {
    id: row.id,
    patientUid: row.patientUid,
    patientName: row.patientName,
    patientEmail: row.patientEmail,
    patientPhone: row.patientPhone,
    doctorId: row.doctorId,
    doctorName: row.docFullName,
    doctorSpecialty: getSpecialtyLabel(row.docSpecialty),
    doctorPhone: row.docPhone,
    clinicName: row.docClinicName,
    clinicAddress,
    consultationFee: row.docFee,
    mapsUrl,
    visitDate: row.visitDate,
    visitSlot: row.visitSlot,
    reason: row.reason,
    status: row.status,
    createdAt:
      row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    documents: docs,
  };
}

export async function createPatientAppointment(params: {
  patientUid: string;
  patientName: string;
  patientEmail: string;
  patientPhone?: string | null;
  doctorId: string;
  visitDate: string;
  visitSlot: string;
  reason?: string | null;
}): Promise<{ ok: true; appointment: AppointmentDTO } | { ok: false; status: number; error: string }> {
  await ensureAppointmentTables();
  const pool = getPool();

  const docRes = await pool.query<{
    id: string;
    fullName: string;
    primarySpecialty: string | null;
    phone: string | null;
    clinicName: string | null;
    address: string | null;
    locality: string | null;
    city: string;
    consultationFee: string | null;
    googlePlaceId: string | null;
    optedOut: boolean;
  }>(
    `SELECT id, "fullName", "primarySpecialty", phone, "clinicName", address, locality, city, "consultationFee", "googlePlaceId", "optedOut"
     FROM "Doctor" WHERE id = $1 LIMIT 1`,
    [params.doctorId]
  );

  const doctor = docRes.rows[0];
  if (!doctor || doctor.optedOut) {
    return { ok: false, status: 404, error: "Selected doctor was not found." };
  }

  const clinicAddressSnapshot =
    [doctor.clinicName, doctor.address, doctor.locality, doctor.city].filter(Boolean).join(", ") ||
    "N/A";
  const mapsUrlSnapshot = buildDynamicGoogleMapsUrl({
    googlePlaceId: doctor.googlePlaceId,
    venueName: doctor.clinicName,
    address: doctor.address,
    locality: doctor.locality,
    city: doctor.city,
    doctorName: doctor.fullName,
  });

  const id = `appt-${crypto.randomUUID().slice(0, 12)}`;
  await pool.query(
    `INSERT INTO "Appointment"
     (id, "patientUid", "patientName", "patientEmail", "patientPhone", "doctorId", "visitDate", "visitSlot", reason, "clinicAddressSnapshot", "mapsUrlSnapshot", status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'BOOKED')`,
    [
      id,
      params.patientUid,
      params.patientName.trim() || "Patient",
      params.patientEmail.trim(),
      params.patientPhone?.trim() || null,
      doctor.id,
      params.visitDate,
      params.visitSlot,
      params.reason?.trim() || null,
      clinicAddressSnapshot,
      mapsUrlSnapshot,
    ]
  );

  return {
    ok: true,
    appointment: {
      id,
      patientUid: params.patientUid,
      patientName: params.patientName.trim() || "Patient",
      patientEmail: params.patientEmail.trim(),
      patientPhone: params.patientPhone?.trim() || null,
      doctorId: doctor.id,
      doctorName: doctor.fullName,
      doctorSpecialty: getSpecialtyLabel(doctor.primarySpecialty),
      doctorPhone: doctor.phone,
      clinicName: doctor.clinicName,
      clinicAddress: clinicAddressSnapshot,
      consultationFee: doctor.consultationFee,
      mapsUrl: mapsUrlSnapshot,
      visitDate: params.visitDate,
      visitSlot: params.visitSlot,
      reason: params.reason?.trim() || null,
      status: "BOOKED",
      createdAt: new Date().toISOString(),
      documents: [],
    },
  };
}

export async function listPatientAppointments(patientUid: string): Promise<AppointmentDTO[]> {
  await ensureAppointmentTables();
  const pool = getPool();

  const apptsRes = await pool.query<AppointmentJoinedRow>(
    `SELECT a.*, d."fullName" AS "docFullName", d."primarySpecialty" AS "docSpecialty",
            d.phone AS "docPhone", d."clinicName" AS "docClinicName", d.address AS "docAddress",
            d.locality AS "docLocality", d.city AS "docCity", d."consultationFee" AS "docFee",
            d."googlePlaceId" AS "docPlaceId"
     FROM "Appointment" a
     JOIN "Doctor" d ON d.id = a."doctorId"
     WHERE a."patientUid" = $1
     ORDER BY a."visitDate" ASC, a."createdAt" DESC`,
    [patientUid]
  );

  if (apptsRes.rows.length === 0) return [];
  const apptIds = apptsRes.rows.map((r) => r.id);
  const docsRes = await pool.query<DocRow>(
    `SELECT id, "appointmentId", "patientUid", "doctorId", title, category, "fileName", "mimeType",
            "sizeBytes", notes, "storageProvider", "driveFileId", "driveWebViewLink",
            "patientAccess", "doctorAccess", "createdAt", "updatedAt"
     FROM "HealthDocument"
     WHERE "appointmentId" = ANY($1::text[])
     ORDER BY "createdAt" DESC`,
    [apptIds]
  );

  const byAppt = new Map<string, HealthDocumentDTO[]>();
  for (const row of docsRes.rows) {
    const list = byAppt.get(row.appointmentId) ?? [];
    list.push(mapDocDto(row, "patient"));
    byAppt.set(row.appointmentId, list);
  }

  return apptsRes.rows.map((r) => mapAppointmentDto(r, byAppt.get(r.id) ?? []));
}

export async function listDoctorBookedAppointments(doctorId: string): Promise<AppointmentDTO[]> {
  await ensureAppointmentTables();
  const pool = getPool();

  const apptsRes = await pool.query<AppointmentJoinedRow>(
    `SELECT a.*, d."fullName" AS "docFullName", d."primarySpecialty" AS "docSpecialty",
            d.phone AS "docPhone", d."clinicName" AS "docClinicName", d.address AS "docAddress",
            d.locality AS "docLocality", d.city AS "docCity", d."consultationFee" AS "docFee",
            d."googlePlaceId" AS "docPlaceId"
     FROM "Appointment" a
     JOIN "Doctor" d ON d.id = a."doctorId"
     WHERE a."doctorId" = $1 AND a.status != 'CANCELLED'
     ORDER BY a."visitDate" ASC, a."createdAt" DESC`,
    [doctorId]
  );

  if (apptsRes.rows.length === 0) return [];
  const apptIds = apptsRes.rows.map((r) => r.id);
  const docsRes = await pool.query<DocRow>(
    `SELECT id, "appointmentId", "patientUid", "doctorId", title, category, "fileName", "mimeType",
            "sizeBytes", notes, "storageProvider", "driveFileId", "driveWebViewLink",
            "patientAccess", "doctorAccess", "createdAt", "updatedAt"
     FROM "HealthDocument"
     WHERE "appointmentId" = ANY($1::text[])
     ORDER BY "createdAt" DESC`,
    [apptIds]
  );

  const byAppt = new Map<string, HealthDocumentDTO[]>();
  for (const row of docsRes.rows) {
    const list = byAppt.get(row.appointmentId) ?? [];
    list.push(mapDocDto(row, "doctor"));
    byAppt.set(row.appointmentId, list);
  }

  return apptsRes.rows.map((r) => mapAppointmentDto(r, byAppt.get(r.id) ?? []));
}

export async function addHealthDocumentToAppointment(params: {
  appointmentId: string;
  patientUid: string;
  patientEmail: string;
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  bytes: Buffer;
  notes?: string | null;
}): Promise<{ ok: true; document: HealthDocumentDTO } | { ok: false; status: number; error: string }> {
  await ensureAppointmentTables();
  const pool = getPool();

  const apptRes = await pool.query<{
    id: string;
    patientUid: string;
    doctorId: string;
    status: string;
  }>(
    `SELECT id, "patientUid", "doctorId", status FROM "Appointment" WHERE id = $1 LIMIT 1`,
    [params.appointmentId]
  );

  const appt = apptRes.rows[0];
  if (!appt) {
    return { ok: false, status: 404, error: "Booked appointment not found." };
  }
  if (appt.patientUid !== params.patientUid) {
    return {
      ok: false,
      status: 403,
      error: "Only the patient who booked this appointment can upload documents.",
    };
  }
  if (appt.status === "CANCELLED") {
    return {
      ok: false,
      status: 400,
      error: "Cannot upload health documents to a cancelled appointment.",
    };
  }

  // Look up doctor private contact email if available to share Drive read-only link
  const contactRes = await pool.query<{ email: string | null }>(
    `SELECT email FROM "DoctorPrivateContact" WHERE "doctorId" = $1 LIMIT 1`,
    [appt.doctorId]
  );

  const stored = await storeHealthDocument({
    fileName: params.fileName,
    mimeType: params.mimeType,
    bytes: params.bytes,
    patientEmail: params.patientEmail,
    doctorEmail: contactRes.rows[0]?.email ?? null,
    appointmentId: appt.id,
  });

  const docId = `doc-${crypto.randomUUID().slice(0, 12)}`;
  const insertRes = await pool.query<DocRow>(
    `INSERT INTO "HealthDocument"
     (id, "appointmentId", "patientUid", "doctorId", title, category, "fileName", "mimeType", "sizeBytes", notes,
      "storageProvider", "driveFileId", "driveWebViewLink", "fileDataBase64", "patientAccess", "doctorAccess")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'read_write', 'read_only')
     RETURNING id, "appointmentId", "patientUid", "doctorId", title, category, "fileName", "mimeType", "sizeBytes", notes,
               "storageProvider", "driveFileId", "driveWebViewLink", "patientAccess", "doctorAccess", "createdAt", "updatedAt"`,
    [
      docId,
      appt.id,
      params.patientUid,
      appt.doctorId,
      params.title.trim() || params.fileName,
      params.category.trim() || "Lab Report",
      params.fileName,
      params.mimeType,
      params.bytes.byteLength,
      params.notes?.trim() || null,
      stored.storageProvider,
      stored.driveFileId,
      stored.driveWebViewLink,
      stored.fileDataBase64,
    ]
  );

  return { ok: true, document: mapDocDto(insertRes.rows[0], "patient") };
}

export async function getHealthDocumentWithAccess(params: {
  documentId: string;
  patientUid?: string | null;
  doctorId?: string | null;
}): Promise<
  | {
      ok: true;
      role: "patient" | "doctor";
      document: HealthDocumentDTO;
      fileName: string;
      mimeType: string;
      bytes: Buffer | null;
      driveWebViewLink: string | null;
    }
  | { ok: false; status: number; error: string }
> {
  await ensureAppointmentTables();
  const pool = getPool();

  const res = await pool.query<DocRow>(
    `SELECT * FROM "HealthDocument" WHERE id = $1 LIMIT 1`,
    [params.documentId]
  );
  const row = res.rows[0];
  if (!row) {
    return { ok: false, status: 404, error: "Health document not found." };
  }

  let role: "patient" | "doctor" | null = null;
  if (params.patientUid && row.patientUid === params.patientUid) {
    role = "patient";
  } else if (params.doctorId && row.doctorId === params.doctorId) {
    role = "doctor";
  }

  if (!role) {
    return {
      ok: false,
      status: 403,
      error: "Access denied. Only the uploading patient or the booked doctor may view this document.",
    };
  }

  let bytes: Buffer | null = null;
  if (row.fileDataBase64) {
    bytes = Buffer.from(row.fileDataBase64, "base64");
  } else if (row.driveFileId) {
    bytes = await downloadFromGoogleDrive(row.driveFileId);
  }

  return {
    ok: true,
    role,
    document: mapDocDto(row, role),
    fileName: row.fileName,
    mimeType: row.mimeType,
    bytes,
    driveWebViewLink: row.driveWebViewLink,
  };
}

export async function updateHealthDocumentByPatient(params: {
  documentId: string;
  patientUid: string;
  patientEmail: string;
  title?: string;
  category?: string;
  notes?: string | null;
  replacementFile?: {
    fileName: string;
    mimeType: string;
    bytes: Buffer;
  };
}): Promise<{ ok: true; document: HealthDocumentDTO } | { ok: false; status: number; error: string }> {
  await ensureAppointmentTables();
  const pool = getPool();

  const existingRes = await pool.query<DocRow>(
    `SELECT * FROM "HealthDocument" WHERE id = $1 LIMIT 1`,
    [params.documentId]
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    return { ok: false, status: 404, error: "Health document not found." };
  }
  if (existing.patientUid !== params.patientUid) {
    return {
      ok: false,
      status: 403,
      error: "Read-only restriction: only the patient who uploaded this document can edit it.",
    };
  }

  let storageFields = {
    fileName: existing.fileName,
    mimeType: existing.mimeType,
    sizeBytes: existing.sizeBytes,
    storageProvider: existing.storageProvider,
    driveFileId: existing.driveFileId,
    driveWebViewLink: existing.driveWebViewLink,
    fileDataBase64: existing.fileDataBase64,
  };

  if (params.replacementFile) {
    if (existing.driveFileId) {
      await deleteFromGoogleDrive(existing.driveFileId);
    }
    const contactRes = await pool.query<{ email: string | null }>(
      `SELECT email FROM "DoctorPrivateContact" WHERE "doctorId" = $1 LIMIT 1`,
      [existing.doctorId]
    );
    const stored = await storeHealthDocument({
      fileName: params.replacementFile.fileName,
      mimeType: params.replacementFile.mimeType,
      bytes: params.replacementFile.bytes,
      patientEmail: params.patientEmail,
      doctorEmail: contactRes.rows[0]?.email ?? null,
      appointmentId: existing.appointmentId,
    });
    storageFields = {
      fileName: params.replacementFile.fileName,
      mimeType: params.replacementFile.mimeType,
      sizeBytes: params.replacementFile.bytes.byteLength,
      storageProvider: stored.storageProvider,
      driveFileId: stored.driveFileId,
      driveWebViewLink: stored.driveWebViewLink,
      fileDataBase64: stored.fileDataBase64,
    };
  }

  const updatedRes = await pool.query<DocRow>(
    `UPDATE "HealthDocument"
     SET title = COALESCE($2, title),
         category = COALESCE($3, category),
         notes = COALESCE($4, notes),
         "fileName" = $5,
         "mimeType" = $6,
         "sizeBytes" = $7,
         "storageProvider" = $8,
         "driveFileId" = $9,
         "driveWebViewLink" = $10,
         "fileDataBase64" = $11,
         "updatedAt" = NOW()
     WHERE id = $1 AND "patientUid" = $12
     RETURNING id, "appointmentId", "patientUid", "doctorId", title, category, "fileName", "mimeType", "sizeBytes", notes,
               "storageProvider", "driveFileId", "driveWebViewLink", "patientAccess", "doctorAccess", "createdAt", "updatedAt"`,
    [
      params.documentId,
      params.title?.trim() || null,
      params.category?.trim() || null,
      params.notes !== undefined ? params.notes : null,
      storageFields.fileName,
      storageFields.mimeType,
      storageFields.sizeBytes,
      storageFields.storageProvider,
      storageFields.driveFileId,
      storageFields.driveWebViewLink,
      storageFields.fileDataBase64,
      params.patientUid,
    ]
  );

  return { ok: true, document: mapDocDto(updatedRes.rows[0], "patient") };
}

export async function deleteHealthDocumentByPatient(params: {
  documentId: string;
  patientUid: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  await ensureAppointmentTables();
  const pool = getPool();

  const existingRes = await pool.query<DocRow>(
    `SELECT id, "patientUid", "driveFileId" FROM "HealthDocument" WHERE id = $1 LIMIT 1`,
    [params.documentId]
  );
  const existing = existingRes.rows[0];
  if (!existing) {
    return { ok: false, status: 404, error: "Health document not found." };
  }
  if (existing.patientUid !== params.patientUid) {
    return {
      ok: false,
      status: 403,
      error: "Read-only restriction: only the uploading patient can delete this document.",
    };
  }

  if (existing.driveFileId) {
    await deleteFromGoogleDrive(existing.driveFileId);
  }
  await pool.query(`DELETE FROM "HealthDocument" WHERE id = $1 AND "patientUid" = $2`, [
    params.documentId,
    params.patientUid,
  ]);
  return { ok: true };
}
