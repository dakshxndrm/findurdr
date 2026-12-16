import { NextResponse } from "next/server";
import { verifyFirebaseRequest } from "@/lib/auth-server";
import { addHealthDocumentToAppointment } from "@/lib/appointments-db";
import { isGoogleDriveConfigured } from "@/lib/document-storage";

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB cap
const ALLOWED_MIME_PREFIXES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

function isAllowedMime(mime: string): boolean {
  const normalized = mime.toLowerCase().split(";")[0].trim();
  return ALLOWED_MIME_PREFIXES.includes(normalized);
}

export async function POST(req: Request) {
  const patient = await verifyFirebaseRequest(req);
  if (!patient) {
    return NextResponse.json(
      { error: "Please sign in or register to upload health documents." },
      { status: 401 }
    );
  }

  try {
    const formData = await req.formData();
    const appointmentId = String(formData.get("appointmentId") || "").trim();
    const title = String(formData.get("title") || "").trim();
    const category = String(formData.get("category") || "Lab Report").trim();
    const notes = String(formData.get("notes") || "").trim();
    const file = formData.get("file");

    if (!appointmentId) {
      return NextResponse.json({ error: "appointmentId is required." }, { status: 400 });
    }
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Please select a health file to upload." }, { status: 400 });
    }
    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "File exceeds the 4 MB upload limit." },
        { status: 400 }
      );
    }

    const mimeType = file.type || "application/octet-stream";
    if (!isAllowedMime(mimeType)) {
      return NextResponse.json(
        { error: "Supported formats: PDF, JPG, PNG, WEBP, DOC/DOCX, or TXT." },
        { status: 400 }
      );
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const result = await addHealthDocumentToAppointment({
      appointmentId,
      patientUid: patient.uid,
      patientEmail: patient.email,
      title: title || file.name,
      category,
      fileName: file.name,
      mimeType,
      bytes,
      notes: notes || null,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json(
      {
        ok: true,
        document: result.document,
        storageMode: isGoogleDriveConfigured() ? "google_drive" : "staged_db",
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/documents failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Document upload failed." }, { status: 500 });
  }
}
