/**
 * Server-side Google Places Details (New) Live Fetcher — v2 Compliance Core
 *
 * Rules (v2 Section 3 & 8):
 * - NEVER persists Google-derived fields to disk or DB.
 * - Enforces explicit X-Goog-FieldMask per call.
 * - In-memory TTL cache (<= 5 min) + in-flight request coalescing.
 * - Daily request cap & monthly budget guard via Postgres ApiUsage table.
 * - 4s timeout + graceful "unavailable" fallback with Google Maps place_id URL.
 */

import { getPool } from "./supabase-db";

export type PlaceField =
  | "id"
  | "displayName"
  | "nationalPhoneNumber"
  | "currentOpeningHours.openNow"
  | "regularOpeningHours"
  | "rating"
  | "userRatingCount"
  | "googleMapsUri"
  | "websiteUri"
  | "reviews"
  | "formattedAddress"
  | "location"
  | "photos";

export const CARD_PLACE_FIELDS: PlaceField[] = [
  "displayName",
  "nationalPhoneNumber",
  "currentOpeningHours.openNow",
  "rating",
  "userRatingCount",
  "googleMapsUri",
];

export const PROFILE_PLACE_FIELDS: PlaceField[] = [
  ...CARD_PLACE_FIELDS,
  "regularOpeningHours",
  "websiteUri",
  "reviews",
  "formattedAddress",
  "location",
  "photos",
];

export interface LiveReviewItem {
  authorName: string;
  rating: number;
  text: string;
  publishedAt: string | null;
}

export interface LivePlaceData {
  placeId: string;
  displayName: string | null;
  nationalPhoneNumber: string | null;
  openNow: boolean | null;
  weekdayDescriptions: string[];
  rating: number | null;
  userRatingCount: number | null;
  googleMapsUri: string;
  websiteUri: string | null;
  formattedAddress: string | null;
  location: { lat: number; lng: number } | null;
  reviews: LiveReviewItem[];
  photos: Array<{ url: string; attribution: string | null }>;
}

export type LiveDetailsResult =
  | {
      source: "google_live";
      placeId: string;
      fetchedAt: string;
      cached: boolean;
      data: LivePlaceData;
    }
  | {
      source: "unavailable";
      placeId: string;
      mapsUrl: string;
      reason: string;
    };

const CACHE_TTL_MS = 4 * 60 * 1000; // <= 5 minutes per compliance policy
const MAX_CACHE_ENTRIES = 500;
const REQUEST_TIMEOUT_MS = 4000;
const EST_DETAIL_COST_USD = 0.025; // Preferred/Enterprise Place Details SKU estimate

interface CacheEntry {
  expiresAt: number;
  fetchedAt: string;
  data: LivePlaceData;
}

const liveCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<LiveDetailsResult>>();

export function resetGoogleLiveCacheForTests(): void {
  liveCache.clear();
  inFlightRequests.clear();
}

export function buildPlaceMapsUrl(placeId: string): string {
  return `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId.trim())}`;
}

function buildFieldMask(fields: PlaceField[]): string {
  const unique = Array.from(new Set(fields)).filter(Boolean);
  return unique.join(",");
}

function setBoundedCache(key: string, entry: CacheEntry): void {
  if (liveCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = liveCache.keys().next().value;
    if (oldestKey) liveCache.delete(oldestKey);
  }
  liveCache.set(key, entry);
}

async function checkAndIncrementDailyCap(): Promise<{ allowed: boolean; reason?: string }> {
  const dailyCap = Number(process.env.GOOGLE_DAILY_REQUEST_CAP || "200") || 200;
  const monthlyBudget = Number(process.env.GOOGLE_MONTHLY_BUDGET_USD || "20") || 20;

  if (!process.env.SUPABASE_DATABASE_URL && !process.env.DATABASE_URL) {
    return { allowed: true };
  }

  try {
    const pool = getPool();
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    const monthPrefix = `${now.toISOString().slice(0, 7)}%`;

    const [dayRes, monthRes] = await Promise.all([
      pool.query<{ calls: number }>(
        `SELECT calls FROM "ApiUsage" WHERE date = $1 AND api = 'google_places_live'`,
        [todayStr]
      ),
      pool.query<{ total: number }>(
        `SELECT COALESCE(SUM("estCostUsd"), 0) AS total FROM "ApiUsage" WHERE date LIKE $1 AND api LIKE 'google_places%'`,
        [monthPrefix]
      ),
    ]);

    const todayCalls = Number(dayRes.rows[0]?.calls ?? 0);
    if (todayCalls >= dailyCap) {
      return { allowed: false, reason: "daily_cap_reached" };
    }

    const monthSpend = Number(monthRes.rows[0]?.total ?? 0);
    if (monthSpend + EST_DETAIL_COST_USD > monthlyBudget) {
      return { allowed: false, reason: "monthly_budget_reached" };
    }

    await pool.query(
      `INSERT INTO "ApiUsage" (date, api, calls, "estCostUsd")
       VALUES ($1, 'google_places_live', 1, $2)
       ON CONFLICT (date, api) DO UPDATE SET
         calls = "ApiUsage".calls + 1,
         "estCostUsd" = "ApiUsage"."estCostUsd" + EXCLUDED."estCostUsd"`,
      [todayStr, EST_DETAIL_COST_USD]
    );

    return { allowed: true };
  } catch {
    // Do not crash live endpoint if ApiUsage table hasn't been initialized yet in tests
    return { allowed: true };
  }
}

export async function getLiveDetails(
  placeId: string,
  fields: PlaceField[] = CARD_PLACE_FIELDS
): Promise<LiveDetailsResult> {
  const cleanId = (placeId || "").trim();
  const mapsUrl = buildPlaceMapsUrl(cleanId || "");

  if (!cleanId || !/^[A-Za-z0-9_-]{8,128}$/.test(cleanId)) {
    return { source: "unavailable", placeId: cleanId, mapsUrl, reason: "invalid_place_id" };
  }

  const sortedFields = Array.from(new Set(fields)).sort();
  if (sortedFields.length === 0) {
    return { source: "unavailable", placeId: cleanId, mapsUrl, reason: "empty_field_mask" };
  }

  const cacheKey = `${cleanId}|${sortedFields.join(",")}`;
  const nowMs = Date.now();
  const cached = liveCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) {
    return {
      source: "google_live",
      placeId: cleanId,
      fetchedAt: cached.fetchedAt,
      cached: true,
      data: cached.data,
    };
  }

  const existingFlight = inFlightRequests.get(cacheKey);
  if (existingFlight) {
    return existingFlight;
  }

  const promise = (async (): Promise<LiveDetailsResult> => {
    const apiKey = process.env.GOOGLE_PLACES_API_KEY?.trim();
    if (!apiKey) {
      return { source: "unavailable", placeId: cleanId, mapsUrl, reason: "api_key_missing" };
    }

    const cap = await checkAndIncrementDailyCap();
    if (!cap.allowed) {
      return {
        source: "unavailable",
        placeId: cleanId,
        mapsUrl,
        reason: cap.reason || "quota_exceeded",
      };
    }

    const mask = buildFieldMask(sortedFields);
    const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(cleanId)}`;

    try {
      const resp = await fetch(url, {
        method: "GET",
        headers: {
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": mask,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!resp.ok) {
        return {
          source: "unavailable",
          placeId: cleanId,
          mapsUrl,
          reason: `upstream_${resp.status}`,
        };
      }

      const raw = (await resp.json()) as Record<string, unknown>;
      const curHours = (raw.currentOpeningHours as Record<string, unknown> | undefined) ?? {};
      const regHours = (raw.regularOpeningHours as Record<string, unknown> | undefined) ?? {};
      const loc = raw.location as { latitude?: number; longitude?: number } | undefined;

      const rawReviews = Array.isArray(raw.reviews) ? raw.reviews : [];
      const reviews: LiveReviewItem[] = rawReviews.slice(0, 5).map((r) => {
        const revObj = r as Record<string, unknown>;
        const textObj = (revObj.text || revObj.originalText || {}) as { text?: string };
        const attr = (revObj.authorAttribution || {}) as { displayName?: string };
        return {
          authorName: attr.displayName || "Google User",
          rating: Number(revObj.rating ?? 5),
          text: String(textObj.text || "").trim(),
          publishedAt: (revObj.relativePublishTimeDescription as string | undefined) ?? null,
        };
      }).filter((r) => r.text.length > 0);

      const rawPhotos = Array.isArray(raw.photos) ? raw.photos : [];
      const photos = rawPhotos
        .slice(0, 4)
        .map((p) => {
          const pObj = p as { name?: string; authorAttributions?: Array<{ displayName?: string }> };
          const pname = (pObj.name || "").trim();
          if (!pname) return null;
          return {
            url: `/api/photo?name=${encodeURIComponent(pname)}&w=800`,
            attribution: pObj.authorAttributions?.[0]?.displayName ?? null,
          };
        })
        .filter((p): p is { url: string; attribution: string | null } => Boolean(p));

      const data: LivePlaceData = {
        placeId: cleanId,
        displayName: ((raw.displayName as { text?: string } | undefined)?.text ?? null),
        nationalPhoneNumber: (raw.nationalPhoneNumber as string | undefined) ?? null,
        openNow: typeof curHours.openNow === "boolean" ? curHours.openNow : null,
        weekdayDescriptions: Array.isArray(regHours.weekdayDescriptions)
          ? regHours.weekdayDescriptions.map(String)
          : [],
        rating: typeof raw.rating === "number" ? raw.rating : null,
        userRatingCount: typeof raw.userRatingCount === "number" ? raw.userRatingCount : null,
        googleMapsUri: (raw.googleMapsUri as string | undefined) || mapsUrl,
        websiteUri: (raw.websiteUri as string | undefined) ?? null,
        formattedAddress: (raw.formattedAddress as string | undefined) ?? null,
        location:
          typeof loc?.latitude === "number" && typeof loc?.longitude === "number"
            ? { lat: loc.latitude, lng: loc.longitude }
            : null,
        reviews,
        photos,
      };

      const fetchedAt = new Date().toISOString();
      setBoundedCache(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        fetchedAt,
        data,
      });

      return {
        source: "google_live",
        placeId: cleanId,
        fetchedAt,
        cached: false,
        data,
      };
    } catch {
      return {
        source: "unavailable",
        placeId: cleanId,
        mapsUrl,
        reason: "network_or_timeout",
      };
    } finally {
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, promise);
  return promise;
}
