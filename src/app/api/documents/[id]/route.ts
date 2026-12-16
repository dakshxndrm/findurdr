import { NextResponse } from "next/server";
import { verifyDoctorPortalToken, verifyFirebaseRequest } from "@/lib/auth-server";
import {
  deleteHealthDocumentByPatient,
  getHealthDocumentWithAccess,
  updateHealthDocumentByPatient,
} from "@/lib/appointments-db";
import { validateHealthDocumentUpload } from "@/lib/document-storage";
import { parseJsonBody } from "@/lib/rate-limit";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const patient = await verifyFirebaseRequest(req);
  const url = new URL(req.url);
  const doctorToken = req.headers.get("x-doctor-token");
  const doctor = verifyDoctorPortalToken(doctorToken);

  if (!patient && !doctor) {
    return NextResponse.json(
      { error: "Sign in as the uploading patient or verified doctor to view this file." },
      { status: 401 }
    );
  }

  const res = await getHealthDocumentWithAccess({
    documentId: id,
    patientUid: patient?.uid ?? null,
    doctorId: doctor?.doctorId ?? null,
  });

  if (!res.ok) {
    return NextResponse.json({ error: res.error }, { status: res.status });
  }

  if (url.searchParams.get("meta") === "1") {
    return NextResponse.json({
      ok: true,
      role: res.role,
      document: res.document,
    });
  }

  if (!res.bytes) {
    if (res.driveWebViewLink) {
      return NextResponse.redirect(res.driveWebViewLink);
    }
    return NextResponse.json({ error: "Document binary unavailable." }, { status: 404 });
  }

  return new NextResponse(new Uint8Array(res.bytes), {
    status: 200,
    headers: {
      "Content-Type": res.mimeType || "application/octet-stream",
      "Content-Disposition": `inline; filename="${res.fileName.replace(/["\r\n]/g, "")}"`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox",
      "Cache-Control": "private, no-store",
      "X-FindUrDr-Access-Role": res.role === "doctor" ? "read_only" : "read_write",
    },
  });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const patient = await verifyFirebaseRequest(req);
  const doctorToken = req.headers.get("x-doctor-token");
  const doctor = verifyDoctorPortalToken(doctorToken);

  if (!patient) {
    if (doctor) {
      return NextResponse.json(
        {
          error:
            "Read-only access: doctors cannot modify or overwrite patient health documents.",
        },
        { status: 403 }
      );
    }
    return NextResponse.json({ error: "Patient sign-in required to edit." }, { status: 401 });
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    let title: string | undefined;
    let category: string | undefined;
    let notes: string | null | undefined;
    let replacementFile:
      | { fileName: string; mimeType: string; bytes: Buffer }
      | undefined;

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const rawTitle = formData.get("title");
      const rawCategory = formData.get("category");
      const rawNotes = formData.get("notes");
      if (typeof rawTitle === "string") title = rawTitle;
      if (typeof rawCategory === "string") category = rawCategory;
      if (typeof rawNotes === "string") notes = rawNotes;
      const file = formData.get("file");
      if (file instanceof File && file.size > 0) {
        const mimeType = file.type || "application/octet-stream";
        const fileError = validateHealthDocumentUpload(mimeType, file.size);
        if (fileError) {
          return NextResponse.json({ error: fileError }, { status: 400 });
        }
        replacementFile = {
          fileName: file.name,
          mimeType,
          bytes: Buffer.from(await file.arrayBuffer()),
        };
      }
    } else {
      const parsedJson = await parseJsonBody<{
        title?: string;
        category?: string;
        notes?: string | null;
      }>(req);
      if (!parsedJson.ok) return parsedJson.response;
      title = parsedJson.data.title;
      category = parsedJson.data.category;
      notes = parsedJson.data.notes;
    }

    const updated = await updateHealthDocumentByPatient({
      documentId: id,
      patientUid: patient.uid,
      patientEmail: patient.email,
      title,
      category,
      notes,
      replacementFile,
    });

    if (!updated.ok) {
      return NextResponse.json({ error: updated.error }, { status: updated.status });
    }

    return NextResponse.json({ ok: true, document: updated.document });
  } catch (err) {
    console.error("PATCH /api/documents/[id] failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Could not update health document." }, { status: 500 });
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const patient = await verifyFirebaseRequest(req);
  const doctorToken = req.headers.get("x-doctor-token");
  const doctor = verifyDoctorPortalToken(doctorToken);

  if (!patient) {
    if (doctor) {
      return NextResponse.json(
        { error: "Read-only access: doctors cannot delete patient health documents." },
        { status: 403 }
      );
    }
    return NextResponse.json({ error: "Patient sign-in required to delete." }, { status: 401 });
  }

  const deleted = await deleteHealthDocumentByPatient({
    documentId: id,
    patientUid: patient.uid,
  });

  if (!deleted.ok) {
    return NextResponse.json({ error: deleted.error }, { status: deleted.status });
  }

  return NextResponse.json({ ok: true });
}
