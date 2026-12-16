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
  GET as getDocument,
  PATCH as patchDocument,
} from "@/app/api/documents/[id]/route";
import { validateHealthDocumentUpload } from "@/lib/document-storage";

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

  it("refuses doctorToken query parameters, blocks unsafe MIME types, and fails closed without prod session secret", async () => {
    const doctorToken = signDoctorPortalToken({
      doctorId: "doc-kota-1",
      nmcRegNo: "RMC-28194",
      fullName: "Dr. Rajesh Sharma",
    });

    // Query parameter token must not authenticate GET /api/documents/[id]
    const queryAuthRes = await getDocument(
      new Request(`http://localhost/api/documents/doc-sample-1?doctorToken=${encodeURIComponent(doctorToken)}`),
      { params: Promise.resolve({ id: "doc-sample-1" }) }
    );
    expect(queryAuthRes.status).toBe(401);

    // Unsafe SVG/HTML MIME rejected in shared upload validator (used by POST & PATCH)
    expect(validateHealthDocumentUpload("text/html", 512)).toMatch(/Supported formats/i);
    expect(validateHealthDocumentUpload("image/svg+xml", 512)).toMatch(/Supported formats/i);
    expect(validateHealthDocumentUpload("application/pdf", 512)).toBeNull();

    // Production without DOCTOR_SESSION_SECRET / ADMIN_REVIEW_PASSWORD refuses hardcoded fallback
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DOCTOR_SESSION_SECRET", "");
    vi.stubEnv("ADMIN_REVIEW_PASSWORD", "");
    vi.stubEnv("SUPABASE_DATABASE_URL", "postgresql://postgres:pass@localhost:5432/postgres");
    try {
      expect(() =>
        signDoctorPortalToken({
          doctorId: "doc-kota-1",
          nmcRegNo: "RMC-28194",
          fullName: "Dr. Rajesh Sharma",
        })
      ).toThrow(/DOCTOR_SESSION_SECRET/);
      expect(verifyDoctorPortalToken(doctorToken)).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
