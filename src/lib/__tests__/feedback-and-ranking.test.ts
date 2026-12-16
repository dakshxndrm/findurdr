import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockQuery } = vi.hoisted(() => ({
  mockQuery: vi.fn(),
}));

vi.mock("pg", () => ({
  Pool: vi.fn(() => ({
    query: mockQuery,
    connect: vi.fn(),
  })),
}));

import { POST as feedbackPost } from "@/app/api/feedback/route";
import { resetFeedbackRateLimitForTests } from "@/lib/feedback-rate-limit";
import { queryDoctorByIdOrSlug } from "@/lib/supabase-db";

describe("Phase 6 Patient Feedback & Anti-Abuse (v2 Section 9)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFeedbackRateLimitForTests();
    process.env.SUPABASE_DATABASE_URL = "postgresql://postgres:pass@localhost:5432/postgres";
  });

  it("drops honeypot submissions silently without hitting DB", async () => {
    const res = await feedbackPost(
      new Request("http://localhost/api/feedback", {
        method: "POST",
        body: JSON.stringify({
          doctorId: "doc_1",
          rating: 5,
          website: "http://spam-bot.example",
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("rejects PII phone numbers and profanity in comments", async () => {
    const res = await feedbackPost(
      new Request("http://localhost/api/feedback", {
        method: "POST",
        body: JSON.stringify({
          doctorId: "doc_1",
          rating: 4,
          comment: "Call me on 9829012345 for details",
        }),
      })
    );
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("enforces 90-day duplicate device cooldown and queues comments for moderation", async () => {
    // 1. Clean structured feedback (no comment) -> APPROVED
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: "doc_1" }] }) // Doctor exists
      .mockResolvedValueOnce({ rows: [] }) // No recent feedback in 90d
      .mockResolvedValueOnce({ rows: [] }); // INSERT PatientFeedback

    const okRes = await feedbackPost(
      new Request("http://localhost/api/feedback", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.1" },
        body: JSON.stringify({
          doctorId: "doc_1",
          rating: 5,
          conditionTags: ["knee_pain", "invalid_unlisted_tag"],
          careSignals: ["listens_patiently"],
        }),
      })
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.status).toBe("APPROVED");

    // 2. Duplicate within 90 days -> 429
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: "doc_1" }] })
      .mockResolvedValueOnce({ rows: [{ id: "fb_existing" }] });

    const dupRes = await feedbackPost(
      new Request("http://localhost/api/feedback", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.1" },
        body: JSON.stringify({
          doctorId: "doc_1",
          rating: 4,
        }),
      })
    );
    expect(dupRes.status).toBe(429);

    // 3. Feedback with text comment -> PENDING moderation
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: "doc_1" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const modRes = await feedbackPost(
      new Request("http://localhost/api/feedback", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.2" },
        body: JSON.stringify({
          doctorId: "doc_1",
          rating: 5,
          conditionTags: ["knee_pain"],
          comment: "Very patient explanation of knee exercises.",
        }),
      })
    );
    expect(modRes.status).toBe(200);
    const modJson = await modRes.json();
    expect(modJson.status).toBe("PENDING");
  });

  it("shows capability badges ONLY when >= 3 approved PatientFeedback entries exist", async () => {
    const baseRow = {
      id: "doc_fb",
      slug: "dr-fb-kota",
      fullName: "Dr. FB",
      normalizedName: "fb",
      city: "Kota",
      locality: "Talwandi",
      address: null,
      lat: null,
      lng: null,
      phone: null,
      websiteUrl: null,
      bookingUrl: null,
      googlePlaceId: null,
      matchConfidence: null,
      imaNumber: "IMA-99",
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
      dataSourcesJson: "[]",
      profileCompleteness: 0.6,
      isSampleData: false,
      lastVerifiedAt: new Date(),
    };

    // Only 2 feedback entries -> capabilities must be empty
    mockQuery
      .mockResolvedValueOnce({ rows: [baseRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { id: "f1", doctorId: "doc_fb", conditionTagsJson: '["knee_pain"]', rating: 5, careSignalsJson: "[]", comment: null, createdAt: new Date() },
          { id: "f2", doctorId: "doc_fb", conditionTagsJson: '["knee_pain"]', rating: 4, careSignalsJson: "[]", comment: null, createdAt: new Date() },
        ],
      });

    const underMin = await queryDoctorByIdOrSlug("doc_fb");
    expect(underMin?.capabilities).toHaveLength(0);

    // 3 feedback entries -> capability badge appears
    mockQuery
      .mockResolvedValueOnce({ rows: [baseRow] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { id: "f1", doctorId: "doc_fb", conditionTagsJson: '["knee_pain"]', rating: 5, careSignalsJson: "[]", comment: "Good care", createdAt: new Date() },
          { id: "f2", doctorId: "doc_fb", conditionTagsJson: '["knee_pain"]', rating: 5, careSignalsJson: "[]", comment: null, createdAt: new Date() },
          { id: "f3", doctorId: "doc_fb", conditionTagsJson: '["knee_pain"]', rating: 4, careSignalsJson: "[]", comment: null, createdAt: new Date() },
        ],
      });

    const atMin = await queryDoctorByIdOrSlug("doc_fb");
    expect(atMin?.capabilities).toHaveLength(1);
    expect(atMin?.capabilities[0].tag).toBe("knee_pain");
    expect(atMin?.capabilities[0].mentionCount).toBe(3);
  });
});
