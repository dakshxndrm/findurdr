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

import {
  CARD_PLACE_FIELDS,
  getLiveDetails,
  resetGoogleLiveCacheForTests,
} from "../google-live";

describe("google-live Place Details Service (v2 Section 3 & 8)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetGoogleLiveCacheForTests();
    process.env.GOOGLE_PLACES_API_KEY = "AIzaTestKey";
    process.env.SUPABASE_DATABASE_URL = "postgresql://postgres:pass@localhost:5432/postgres";
    process.env.GOOGLE_DAILY_REQUEST_CAP = "200";
    process.env.GOOGLE_MONTHLY_BUDGET_USD = "20";
  });

  it("enforces X-Goog-FieldMask, caches within TTL, and coalesces in-flight calls", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ calls: 0 }] })
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          displayName: { text: "Dr. Sharma Clinic" },
          nationalPhoneNumber: "0744 243 6012",
          currentOpeningHours: { openNow: true },
          rating: 4.8,
          userRatingCount: 120,
          googleMapsUri: "https://maps.google.com/?cid=123",
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    const [r1, r2] = await Promise.all([
      getLiveDetails("ChIJTestPlace123", CARD_PLACE_FIELDS),
      getLiveDetails("ChIJTestPlace123", CARD_PLACE_FIELDS),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, reqInit] = fetchSpy.mock.calls[0];
    expect((reqInit?.headers as Record<string, string>)["X-Goog-FieldMask"]).toContain(
      "nationalPhoneNumber"
    );
    expect(r1.source).toBe("google_live");
    expect(r2.source).toBe("google_live");

    // Subsequent call hits TTL cache without fetching
    const r3 = await getLiveDetails("ChIJTestPlace123", CARD_PLACE_FIELDS);
    expect(r3.source).toBe("google_live");
    if (r3.source === "google_live") {
      expect(r3.cached).toBe(true);
      expect(r3.data.nationalPhoneNumber).toBe("0744 243 6012");
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    fetchSpy.mockRestore();
  });

  it("stops cleanly when daily quota cap is reached and returns Google Maps fallback", async () => {
    process.env.GOOGLE_DAILY_REQUEST_CAP = "5";
    mockQuery
      .mockResolvedValueOnce({ rows: [{ calls: 5 }] })
      .mockResolvedValueOnce({ rows: [{ total: 1.5 }] });

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await getLiveDetails("ChIJCapReached99", CARD_PLACE_FIELDS);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.source).toBe("unavailable");
    if (res.source === "unavailable") {
      expect(res.reason).toBe("daily_cap_reached");
      expect(res.mapsUrl).toContain("place_id:ChIJCapReached99");
    }
    fetchSpy.mockRestore();
  });

  it("degrades gracefully when API key is missing", async () => {
    delete process.env.GOOGLE_PLACES_API_KEY;
    const res = await getLiveDetails("ChIJNoKey12345", CARD_PLACE_FIELDS);
    expect(res.source).toBe("unavailable");
    if (res.source === "unavailable") {
      expect(res.reason).toBe("api_key_missing");
      expect(res.mapsUrl).toContain("place_id:ChIJNoKey12345");
    }
  });
});
