import { NextResponse } from "next/server";
import { verifyFirebaseRequest } from "@/lib/auth-server";
import { addHealthDocumentToAppointment } from "@/lib/appointments-db";
import {
  isGoogleDriveConfigured,
  validateHealthDocumentUpload,
} from "@/lib/document-storage";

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
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please select a health file to upload." }, { status: 400 });
    }
    const mimeType = file.type || "application/octet-stream";
    const fileError = validateHealthDocumentUpload(mimeType, file.size);
    if (fileError) {
      return NextResponse.json({ error: fileError }, { status: 400 });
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
