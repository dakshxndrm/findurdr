import { describe, expect, it, vi } from "vitest";
import { signDoctorPortalToken, verifyDoctorPortalToken } from "@/lib/auth-server";
import {
  buildDynamicGoogleMapsUrl,
  formatConsultationFee,
  formatDoctorLocation,
} from "@/lib/doctor-display";
import { GET as getAppointments, POST as createAppointment } from "@/app/api/appointments/route";
import {
  DELETE as deleteDocument,
  PATCH as patchDocument,
} from "@/app/api/documents/[id]/route";

describe("Doctor dynamic address, Google Maps link, and fee display", () => {
  it("strips marketing blurbs from scraped addresses and builds a working Google Maps link", () => {
    const loc = formatDoctorLocation({
      name: "Dr. Gopal Lal Meena",
      clinicName: "Surgical Care Clinic",
      hospital: null,
      address:
        "Trusted by 50,000+ Patients Book Appointment Expert Surgical Care 4-K-208, Nayapura, Kota, Rajasthan",
      locality: "Nayapura",
      city: "Kota, Rajasthan",
      googleMapsUrl: null,
      googlePlaceId: null,
      latitude: null,
      longitude: null,
    });

    expect(loc.streetAddress).not.toMatch(/Trusted by 50,000/i);
    expect(loc.streetAddress).toContain("Nayapura");
    expect(loc.mapsUrl).toContain("https://www.google.com/maps/search/?api=1&query=");
    expect(loc.mapsUrl).toContain(encodeURIComponent("Surgical Care Clinic"));
  });

  it("uses place_id Google Maps URL when googlePlaceId is present", () => {
    const url = buildDynamicGoogleMapsUrl({
      googlePlaceId: "ChIJxyz123",
      address: "11-A, Talwandi",
      city: "Kota",
    });
    expect(url).toBe("https://www.google.com/maps/place/?q=place_id:ChIJxyz123");
  });

  it("shows exact fee when confirmed and N/A + specialty range when missing", () => {
    const confirmed = formatConsultationFee({
      consultationFee: "₹500",
      specialtyKey: "orthopedics",
      city: "Kota, Rajasthan",
    });
    expect(confirmed).toEqual({
      display: "₹500",
      rangeHint: null,
      isConfirmed: true,
    });

    const missing = formatConsultationFee({
      consultationFee: null,
      specialtyKey: "orthopedics",
      city: "Kota, Rajasthan",
    });
    expect(missing.display).toBe("N/A");
    expect(missing.isConfirmed).toBe(false);
    expect(missing.rangeHint).toContain("₹500–₹900");
  });
});

describe("Appointment and Health Document RBAC", () => {
  it("requires signed-in patient for listing and creating appointments", async () => {
    const getRes = await getAppointments(new Request("http://localhost/api/appointments"));
    expect(getRes.status).toBe(401);

    const postRes = await createAppointment(
      new Request("http://localhost/api/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doctorId: "doc-1",
          visitDate: "2026-12-20",
          visitSlot: "Morning OPD",
        }),
      })
    );
    expect(postRes.status).toBe(401);
  });

  it("blocks doctors with strict 403 read-only error when trying to edit or delete a patient document", async () => {
    const doctorToken = signDoctorPortalToken({
      doctorId: "doc-kota-1",
      nmcRegNo: "RMC-28194",
      fullName: "Dr. Rajesh Sharma",
    });
    expect(verifyDoctorPortalToken(doctorToken)?.doctorId).toBe("doc-kota-1");

    vi.stubEnv("NEXT_PUBLIC_FIREBASE_API_KEY", "");

    const patchRes = await patchDocument(
      new Request("http://localhost/api/documents/doc-sample-1", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "x-doctor-token": doctorToken,
        },
        body: JSON.stringify({ title: "Tampered Title" }),
      }),
      { params: Promise.resolve({ id: "doc-sample-1" }) }
    );
    expect(patchRes.status).toBe(403);
    const patchBody = await patchRes.json();
    expect(patchBody.error).toMatch(/read-only/i);

    const deleteRes = await deleteDocument(
      new Request("http://localhost/api/documents/doc-sample-1", {
        method: "DELETE",
        headers: { "x-doctor-token": doctorToken },
      }),
      { params: Promise.resolve({ id: "doc-sample-1" }) }
    );
    expect(deleteRes.status).toBe(403);
    vi.unstubAllEnvs();
  });
});
