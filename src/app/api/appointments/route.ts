import { NextResponse } from "next/server";
import { verifyFirebaseRequest } from "@/lib/auth-server";
import {
  createPatientAppointment,
  listPatientAppointments,
} from "@/lib/appointments-db";
import { isGoogleDriveConfigured } from "@/lib/document-storage";
import { parseJsonBody } from "@/lib/rate-limit";

export async function GET(req: Request) {
  const patient = await verifyFirebaseRequest(req);
  if (!patient) {
    return NextResponse.json(
      { error: "Please sign in or register to view your booked appointments." },
      { status: 401 }
    );
  }

  try {
    const appointments = await listPatientAppointments(patient.uid);
    return NextResponse.json({
      appointments,
      storageMode: isGoogleDriveConfigured() ? "google_drive" : "staged_db",
    });
  } catch (err) {
    console.error("GET /api/appointments failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Unable to load appointments." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const patient = await verifyFirebaseRequest(req);
  if (!patient) {
    return NextResponse.json(
      { error: "Sign in or register before booking a doctor appointment." },
      { status: 401 }
    );
  }

  const parsed = await parseJsonBody<{
    doctorId?: string;
    visitDate?: string;
    visitSlot?: string;
    patientName?: string;
    patientPhone?: string;
    reason?: string;
  }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  try {

    const doctorId = (body.doctorId ?? "").trim();
    const visitDate = (body.visitDate ?? "").trim();
    const visitSlot = (body.visitSlot ?? "").trim();

    if (!doctorId || !visitDate || !visitSlot) {
      return NextResponse.json(
        { error: "Doctor, visit date, and OPD slot are required." },
        { status: 400 }
      );
    }

    const res = await createPatientAppointment({
      patientUid: patient.uid,
      patientName: body.patientName?.trim() || patient.name,
      patientEmail: patient.email,
      patientPhone: body.patientPhone,
      doctorId,
      visitDate,
      visitSlot,
      reason: body.reason,
    });

    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }

    return NextResponse.json(
      {
        ok: true,
        appointment: res.appointment,
        storageMode: isGoogleDriveConfigured() ? "google_drive" : "staged_db",
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/appointments failed:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json({ error: "Could not create appointment." }, { status: 500 });
  }
}
