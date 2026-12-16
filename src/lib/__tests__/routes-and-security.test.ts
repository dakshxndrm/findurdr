import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockQuery, mockConnect, mockRunCollector, mockDiscoverDoctor } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
  mockConnect: vi.fn(),
  mockRunCollector: vi.fn(),
  mockDiscoverDoctor: vi.fn(),
}));

vi.mock("pg", () => ({
  Pool: vi.fn(() => ({
    query: mockQuery,
    connect: mockConnect,
  })),
}));

vi.mock("@/lib/doctor-mapper", () => ({
  runPythonCollector: mockRunCollector,
  runPythonDoctorSearch: mockDiscoverDoctor,
}));

vi.mock("@/lib/search-web-fallback", () => ({
  discoverDoctorOnlineAndSave: mockDiscoverDoctor,
}));

import { POST as collectPost } from "@/app/api/collect/route";
import { GET as adminGet, PATCH as adminPatch } from "@/app/api/admin/review/route";
import { GET as photoGet } from "@/app/api/photo/route";
import { POST as recommendPost } from "@/app/api/recommend/route";
import { POST as optOutPost } from "@/app/api/opt-out/route";
import { POST as claimPost } from "@/app/api/claim/route";
import { GET as searchDoctorGet } from "@/app/api/doctors/search/route";
import { GET as liveDoctorGet } from "@/app/api/doctors/[id]/live/route";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as doctorPortalPost } from "@/app/api/doctor-portal/appointments/route";
import { resetGoogleLiveCacheForTests } from "@/lib/google-live";
import { resetOtpTableCacheForTests } from "@/lib/otp";
import { resetRateLimitersForTests } from "@/lib/rate-limit";

describe("Security, Auth, Scaling & OTP Route Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockQuery.mockReset();
    mockConnect.mockReset();
    mockRunCollector.mockReset();
    mockDiscoverDoctor.mockReset();
    resetOtpTableCacheForTests();
    resetGoogleLiveCacheForTests();
    resetRateLimitersForTests();
    process.env.SUPABASE_DATABASE_URL = "postgresql://postgres:pass@localhost:5432/postgres";
    process.env.ADMIN_REVIEW_PASSWORD = "super-secret-admin-pw";
    process.env.GOOGLE_PLACES_API_KEY = "AIzaTestPlacesKey";
    delete process.env.SMS_WEBHOOK_URL;
    delete process.env.ENABLE_SEARCH_WEB_DISCOVERY;
    (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  });

  it("blocks unauthenticated POST /api/collect and rejects wrong passwords", async () => {
    const r1 = await collectPost(
      new Request("http://localhost/api/collect", {
        method: "POST",
        body: JSON.stringify({ city: "Kota" }),
      })
    );
    expect(r1.status).toBe(401);
    expect(mockRunCollector).not.toHaveBeenCalled();

    const r2 = await collectPost(
      new Request("http://localhost/api/collect", {
        method: "POST",
        headers: { "x-admin-password": "wrong" },
        body: JSON.stringify({ city: "Kota" }),
      })
    );
    expect(r2.status).toBe(401);

    mockRunCollector.mockResolvedValueOnce({ ok: true, summary: { upsertedCount: 2 } });
    const r3 = await collectPost(
      new Request("http://localhost/api/collect", {
        method: "POST",
        headers: { "x-admin-password": "super-secret-admin-pw" },
        body: JSON.stringify({ city: "Kota" }),
      })
    );
    expect(r3.status).toBe(200);
    expect(mockRunCollector).toHaveBeenCalledTimes(1);
  });

  it("handles auth and invalid JSON safely on /api/admin/review", async () => {
    const r1 = await adminGet(new Request("http://localhost/api/admin/review"));
    expect(r1.status).toBe(401);

    const r2 = await adminPatch(
      new Request("http://localhost/api/admin/review", {
        method: "PATCH",
        headers: { "x-admin-password": "super-secret-admin-pw" },
        body: "{bad-json",
      })
    );
    expect(r2.status).toBe(400);
  });

  it("validates photo names and proxies without exposing API key", async () => {
    const bad = await photoGet(new Request("http://localhost/api/photo?name=../etc/passwd"));
    expect(bad.status).toBe(400);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        })
      );
    const ok = await photoGet(
      new Request("http://localhost/api/photo?name=places/abc123/photos/ph_999&w=600")
    );
    expect(ok.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://places.googleapis.com/v1/places/abc123/photos/ph_999/media?maxWidthPx=600",
      expect.objectContaining({
        headers: { "X-Goog-Api-Key": "AIzaTestPlacesKey" },
      })
    );
    fetchSpy.mockRestore();
  });

  it("filters POST /api/recommend in SQL and never spawns collector", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await recommendPost(
      new Request("http://localhost/api/recommend", {
        method: "POST",
        body: JSON.stringify({
          city: "Kota, Rajasthan",
          bodyArea: "bones_joints",
          freeText: "knee pain",
          refreshLive: true,
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(mockRunCollector).not.toHaveBeenCalled();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sqlText, params] = mockQuery.mock.calls[0];
    expect(sqlText).toContain('"primarySpecialty" = ANY($2::text[])');
    expect(params[1]).toContain("orthopedics");
  });

  it("queues unverified /api/opt-out submissions instead of hiding doctors immediately", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: "doc_1" }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await optOutPost(
      new Request("http://localhost/api/opt-out", {
        method: "POST",
        body: JSON.stringify({ phone: "9829012345", reason: "Retiring" }),
      })
    );
    expect(res.status).toBe(202);
    const data = await res.json();
    expect(data.queuedForReview).toBe(true);
    expect(data.profilesHidden).toBe(0);
    // Must insert ReviewQueue, NOT update Doctor.optedOut directly
    const allSql = mockQuery.mock.calls.map((c) => String(c[0])).join("\n");
    expect(allSql).toContain('INSERT INTO "ReviewQueue"');
    expect(allSql).not.toContain('"optedOut" = true');
  });

  it("persists OTP challenge in Postgres for /api/claim and rejects wrong OTP", async () => {
    // ensureOtpTable + purge + upsert
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const sendRes = await claimPost(
      new Request("http://localhost/api/claim", {
        method: "POST",
        body: JSON.stringify({
          action: "send_otp",
          nmcRegNo: "RMC-101",
          phone: "9829012345",
        }),
      })
    );
    expect(sendRes.status).toBe(200);
    const sent = await sendRes.json();
    expect(sent.devOtpHint).toMatch(/^\d{6}$/);

    // Verify with wrong OTP -> SELECT returns stored hash, UPDATE increments attempts
    const crypto = await import("node:crypto");
    const expectedHash = crypto
      .createHash("sha256")
      .update(`claim|RMC-101|+919829012345:${sent.devOtpHint}`, "utf8")
      .digest("hex");

    mockQuery
      .mockResolvedValueOnce({
        rows: [{ codeHash: expectedHash, attempts: 0, expiresAt: new Date(Date.now() + 60_000) }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const badVerify = await claimPost(
      new Request("http://localhost/api/claim", {
        method: "POST",
        body: JSON.stringify({
          action: "verify_and_claim",
          nmcRegNo: "RMC-101",
          phone: "9829012345",
          otp: "000000",
        }),
      })
    );
    expect(badVerify.status).toBe(401);
  });

  it("searches database first and falls back to web discovery with cooldown protection", async () => {
    // 1. Query too short -> 400
    const rShort = await searchDoctorGet(new Request("http://localhost/api/doctors/search?q=a"));
    expect(rShort.status).toBe(400);

    // 2. DB hit -> skips web search completely
    const dbDoctorRow = {
      id: "doc_db_1",
      slug: "dr-meera-joshi-kota",
      fullName: "Dr. Meera Joshi",
      normalizedName: "meera joshi",
      city: "Kota",
      locality: "Vigyan Nagar",
      address: "Vigyan Nagar, Kota",
      lat: 25.15,
      lng: 75.84,
      phone: "+919829000000",
      websiteUrl: null,
      bookingUrl: null,
      googlePlaceId: null,
      matchConfidence: null,
      imaNumber: null,
      imaBranch: null,
      nmcRegNo: null,
      verificationStatus: "HOSPITAL_LISTED",
      primarySpecialty: "dermatology",
      specialtyConfidence: 0.9,
      subSpecialtiesJson: "[]",
      qualificationsJson: '["MBBS","MD"]',
      yearsExperience: 10,
      consultationFee: "₹500",
      practiceType: "clinic",
      telehealthAvailable: false,
      bio: null,
      clinicName: null,
      openingHoursJson: "{}",
      dataSourcesJson: '[{"source":"hospital_site","label":"Hospital Site"}]',
      profileCompleteness: 0.85,
      isSampleData: false,
      lastVerifiedAt: new Date(),
    };
    mockQuery
      .mockResolvedValueOnce({ rows: [dbDoctorRow] }) // searchDoctorsByName
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors capabilities
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors reviews
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors images
      .mockResolvedValueOnce({ rows: [] }); // hydrateDoctors PatientFeedback

    const rHit = await searchDoctorGet(
      new Request("http://localhost/api/doctors/search?q=Meera+Joshi&city=Kota")
    );
    expect(rHit.status).toBe(200);
    const hitJson = await rHit.json();
    expect(hitJson.source).toBe("database");
    expect(hitJson.totalFound).toBe(1);
    expect(mockDiscoverDoctor).not.toHaveBeenCalled();

    // 3. Default DB-only search does not spawn web discovery on miss
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const rDefaultMiss = await searchDoctorGet(
      new Request("http://localhost/api/doctors/search?q=Dr.+Meera+Unknown&city=Kota")
    );
    expect(rDefaultMiss.status).toBe(200);
    expect(mockDiscoverDoctor).not.toHaveBeenCalled();

    // 4. When ENABLE_SEARCH_WEB_DISCOVERY=true, DB miss -> checks cache -> spawns web fallback -> writes cache
    process.env.ENABLE_SEARCH_WEB_DISCOVERY = "true";
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // searchDoctorsByName initial miss
      .mockResolvedValueOnce({ rows: [] }) // getDoctorSearchCache miss
      .mockResolvedValueOnce({ rows: [dbDoctorRow] }) // re-query hit
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors capabilities
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors reviews
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors images
      .mockResolvedValueOnce({ rows: [] }) // hydrateDoctors PatientFeedback
      .mockResolvedValueOnce({ rows: [] }); // recordDoctorSearchCache

    mockDiscoverDoctor.mockResolvedValueOnce({
      ok: true,
      sourcesUsed: ["google_places"],
      savedCount: 1,
    });

    const rWeb = await searchDoctorGet(
      new Request("http://localhost/api/doctors/search?q=Dr.+Meera+Unknown&city=Kota", {
        headers: { "x-forwarded-for": "203.0.113.10" },
      })
    );
    expect(rWeb.status).toBe(200);
    const webJson = await rWeb.json();
    expect(webJson.source).toBe("web");
    expect(webJson.totalFound).toBe(1);
    expect(mockDiscoverDoctor).toHaveBeenCalledWith("Dr. Meera Unknown", "Kota");

    // 5. Cooldown hit on repeated unknown lookup skips web fallback
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // DB miss
      .mockResolvedValueOnce({ rows: [{ fetchedAt: new Date(), resultCount: 0 }] }); // cache fresh

    const rCooldown = await searchDoctorGet(
      new Request("http://localhost/api/doctors/search?q=Dr.+Meera+Unknown&city=Kota", {
        headers: { "x-forwarded-for": "203.0.113.10" },
      })
    );
    expect(rCooldown.status).toBe(200);
    const coolJson = await rCooldown.json();
    expect(coolJson.cooldownActive).toBe(true);
    expect(mockDiscoverDoctor).toHaveBeenCalledTimes(1);
  });

  it("never queries DoctorPrivateContact in public endpoints and serves /api/doctors/[id]/live", async () => {
    const docRow = {
      id: "doc_live_1",
      slug: "dr-sharma-kota",
      fullName: "Dr. Sharma",
      normalizedName: "sharma",
      city: "Kota",
      locality: "Talwandi",
      address: null,
      lat: null,
      lng: null,
      phone: null,
      websiteUrl: null,
      bookingUrl: null,
      googlePlaceId: "ChIJLivePlace99",
      matchConfidence: 0.92,
      imaNumber: "IMA-RJ-1",
      imaBranch: "Kota",
      nmcRegNo: null,
      verificationStatus: "IMA_VERIFIED",
      primarySpecialty: "orthopedics",
      specialtyConfidence: 0.9,
      subSpecialtiesJson: "[]",
      qualificationsJson: "[]",
      yearsExperience: null,
      consultationFee: null,
      practiceType: "clinic",
      telehealthAvailable: false,
      bio: null,
      clinicName: null,
      openingHoursJson: "{}",
      dataSourcesJson: '[{"source":"ima_rajasthan","label":"IMA Rajasthan"}]',
      profileCompleteness: 0.5,
      isSampleData: false,
      lastVerifiedAt: new Date(),
    };

    mockQuery
      .mockResolvedValueOnce({ rows: [docRow] }) // queryDoctorByIdOrSlug
      .mockResolvedValueOnce({ rows: [] }) // capabilities
      .mockResolvedValueOnce({ rows: [] }) // reviews
      .mockResolvedValueOnce({ rows: [] }) // images
      .mockResolvedValueOnce({ rows: [] }) // PatientFeedback
      .mockResolvedValueOnce({ rows: [{ calls: 0 }] }) // ApiUsage day
      .mockResolvedValueOnce({ rows: [{ total: 0 }] }) // ApiUsage month
      .mockResolvedValueOnce({ rows: [] }); // ApiUsage increment

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          displayName: { text: "Dr. Sharma Clinic" },
          nationalPhoneNumber: "0744 240 0011",
          currentOpeningHours: { openNow: true },
          rating: 4.7,
          userRatingCount: 55,
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    const res = await liveDoctorGet(new Request("http://localhost/api/doctors/doc_live_1/live"), {
      params: Promise.resolve({ id: "doc_live_1" }),
    });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.source).toBe("google_live");
    expect(json.data.nationalPhoneNumber).toBe("0744 240 0011");

    const allSql = mockQuery.mock.calls.map((c) => String(c[0])).join("\n");
    expect(allSql).not.toContain("DoctorPrivateContact");
    expect(allSql).not.toContain("personalMobile");
    fetchSpy.mockRestore();
  });

  it("blocks /api/collect cleanly on Vercel and reports DB status via /api/health", async () => {
    process.env.VERCEL = "1";
    try {
      const rVercel = await collectPost(
        new Request("http://localhost/api/collect", {
          method: "POST",
          headers: { "x-admin-password": "super-secret-admin-pw" },
          body: JSON.stringify({ city: "Kota" }),
        })
      );
      expect(rVercel.status).toBe(503);
      expect(mockRunCollector).not.toHaveBeenCalled();
    } finally {
      delete process.env.VERCEL;
    }

    mockQuery.mockResolvedValueOnce({ rows: [{ city: "Kota", count: 1245 }] });
    const healthRes = await healthGet();
    expect(healthRes.status).toBe(200);
    const healthJson = await healthRes.json();
    expect(healthJson.ok).toBe(true);
    expect(healthJson.db).toBe("connected");
    expect(healthJson.activeCity).toBe("Kota");
    expect(healthJson.doctorCount).toBe(1245);
  });

  it("blocks doctor portal login on mismatched phone, rate-limits send_otp, and returns 400 on malformed JSON", async () => {
    // Malformed JSON -> 400 across POST endpoints
    const badJson = await recommendPost(
      new Request("http://localhost/api/recommend", {
        method: "POST",
        body: "{bad-json",
      })
    );
    expect(badJson.status).toBe(400);

    // Doctor portal login with valid OTP on attacker phone, but doctor has different registered phone -> 403
    const crypto = await import("node:crypto");
    const challengeKey = "doctor_portal|IMA-RJ-101|+919999999999";
    const otpHash = crypto.createHash("sha256").update(`${challengeKey}:123456`, "utf8").digest("hex");
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // ensureOtpTable (fresh module state or skipped)
      .mockResolvedValueOnce({
        rows: [{ codeHash: otpHash, attempts: 0, expiresAt: new Date(Date.now() + 60_000) }],
      })
      .mockResolvedValueOnce({ rows: [] }) // delete used OTP
      .mockResolvedValueOnce({
        rows: [
          {
            id: "doc_real_1",
            fullName: "Dr. Real",
            phone: "+919829012345",
            personalMobile: null,
          },
        ],
      });

    // Ensure Otp table check doesn't mismatch mock sequence if already initialized
    resetOtpTableCacheForTests();
    const portalRes = await doctorPortalPost(
      new Request("http://localhost/api/doctor-portal/appointments", {
        method: "POST",
        body: JSON.stringify({
          action: "verify_login",
          nmcRegNo: "IMA-RJ-101",
          phone: "9999999999",
          otp: "123456",
        }),
      })
    );
    expect(portalRes.status).toBe(403);

    // Rate-limit OTP flooding (> 5 send_otp per minute per IP)
    for (let i = 0; i < 5; i += 1) {
      mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
      const okSend = await claimPost(
        new Request("http://localhost/api/claim", {
          method: "POST",
          headers: { "x-forwarded-for": "198.51.100.7" },
          body: JSON.stringify({ action: "send_otp", nmcRegNo: "RMC-77", phone: "9829012345" }),
        })
      );
      expect(okSend.status).toBe(200);
    }
    const throttled = await claimPost(
      new Request("http://localhost/api/claim", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.7" },
        body: JSON.stringify({ action: "send_otp", nmcRegNo: "RMC-77", phone: "9829012345" }),
      })
    );
    expect(throttled.status).toBe(429);
  });
});
