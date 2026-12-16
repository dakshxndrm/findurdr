import crypto from "node:crypto";
import { getPool } from "./supabase-db";
import { resolveSpecialtyKey } from "./taxonomy";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

const CLINIC_OR_HOSPITAL_RE =
  /\b(hospital|nursing\s*home|polyclinic|diagnostic|diagnostics|pathology|laboratory|lab|medical\s*(center|centre|store|agency|hall)|pharmacy|chemist|medicos|dental\s*care|eye\s*care|clinic|foundation|trust|institute)\b/i;

interface DiscoveredDoctorRow {
  fullName: string;
  normalizedName: string;
  city: string;
  locality: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  websiteUrl: string | null;
  googlePlaceId: string | null;
  osmId: string | null;
  verificationStatus: "GOOGLE_ONLY" | "UNVERIFIED";
  primarySpecialty: string;
  specialtyConfidence: number;
  openingHoursJson: string;
  dataSourcesJson: string;
}

function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bdr\.?\s*/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function makeSlug(name: string, city: string): string {
  const base = `${name}-${city}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || `doctor-${crypto.randomBytes(4).toString("hex")}`;
}

function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length >= 11 && digits.startsWith("91")) return `+${digits}`;
  return raw.trim() || null;
}

function hashId(val: string): string {
  return crypto.createHash("sha256").update(val.trim().toLowerCase(), "utf8").digest("hex");
}

function inferSpecialtyFromText(text: string): { key: string; confidence: number } {
  const resolved = resolveSpecialtyKey(text);
  if (resolved) return { key: resolved, confidence: 0.6 };
  const low = text.toLowerCase();
  if (/\b(heart|cardio|cardiac)\b/.test(low)) return { key: "cardiology", confidence: 0.55 };
  if (/\b(ortho|bone|joint|spine|fracture)\b/.test(low)) return { key: "orthopedics", confidence: 0.55 };
  if (/\b(skin|derma|hair)\b/.test(low)) return { key: "dermatology", confidence: 0.55 };
  if (/\b(child|pediatric|paediatric)\b/.test(low)) return { key: "pediatrics", confidence: 0.55 };
  if (/\b(gynec|gynae|obstetric|maternity)\b/.test(low)) return { key: "gynecology_obstetrics", confidence: 0.55 };
  if (/\b(dental|dentist|tooth|teeth)\b/.test(low)) return { key: "dentistry", confidence: 0.55 };
  if (/\b(eye|ophthalm|vision|retina|netra)\b/.test(low)) return { key: "ophthalmology", confidence: 0.55 };
  if (/\b(ent|ear|nose|throat)\b/.test(low)) return { key: "ent", confidence: 0.55 };
  if (/\b(neuro|brain)\b/.test(low)) return { key: "neurology", confidence: 0.55 };
  if (/\b(gastro|stomach|liver)\b/.test(low)) return { key: "gastroenterology", confidence: 0.55 };
  return { key: "general_medicine", confidence: 0.35 };
}

async function fetchOsmDoctors(query: string, city: string): Promise<DiscoveredDoctorRow[]> {
  const cityClean = city.split(",")[0].trim() || "Kota";
  try {
    const url = new URL(NOMINATIM_URL);
    url.searchParams.set("q", `${query.trim()} ${city}`);
    url.searchParams.set("format", "json");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("extratags", "1");
    url.searchParams.set("limit", "5");

    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "FindUrDr/1.0 (clinical-discovery)" },
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) return [];
    const items = (await resp.json()) as Array<Record<string, unknown>>;
    const out: DiscoveredDoctorRow[] = [];

    for (const item of items) {
      const cls = String(item.class || "").toLowerCase();
      const itype = String(item.type || "").toLowerCase();
      if (cls !== "amenity" && cls !== "healthcare" && !["doctors", "dentist"].includes(itype)) {
        continue;
      }
      if (["clinic", "hospital"].includes(itype)) {
        continue;
      }
      const osmIdVal = item.osm_id;
      if (!osmIdVal) continue;
      const osmId = `${String(item.osm_type || "node")}/${String(osmIdVal)}`;
      const name = String(item.name || String(item.display_name || "").split(",")[0] || "").trim();
      if (!name || (CLINIC_OR_HOSPITAL_RE.test(name) && !/^\s*dr\.?\s+/i.test(name))) {
        continue;
      }

      const extratags = (item.extratags as Record<string, string> | undefined) ?? {};
      const addrObj = (item.address as Record<string, string> | undefined) ?? {};
      const spec = inferSpecialtyFromText(`${name} ${extratags["healthcare:speciality"] || ""}`);
      const opening = extratags.opening_hours;

      out.push({
        fullName: name,
        normalizedName: normalizeName(name),
        city: cityClean,
        locality: addrObj.suburb || addrObj.neighbourhood || addrObj.road || null,
        address: String(item.display_name || city).trim(),
        lat: item.lat ? Number(item.lat) : null,
        lng: item.lon ? Number(item.lon) : null,
        phone: normalizePhone(extratags.phone || extratags["contact:phone"]),
        websiteUrl: extratags.website || extratags["contact:website"] || null,
        googlePlaceId: null,
        osmId,
        verificationStatus: "UNVERIFIED",
        primarySpecialty: spec.key,
        specialtyConfidence: spec.confidence,
        openingHoursJson: JSON.stringify(opening ? { weekdayText: [opening] } : {}),
        dataSourcesJson: JSON.stringify([
          {
            source: "openstreetmap",
            label: "OpenStreetMap",
            url: `https://www.openstreetmap.org/${osmId}`,
          },
        ]),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function discoverDoctorOnlineAndSave(
  query: string,
  city: string
): Promise<{ ok: boolean; sourcesUsed: string[]; savedCount: number }> {
  const combined = await fetchOsmDoctors(query, city);
  const sourcesUsed = combined.length > 0 ? ["openstreetmap"] : [];
  if (combined.length === 0) {
    return { ok: true, sourcesUsed, savedCount: 0 };
  }

  const pool = getPool();
  const optRes = await pool.query<{ nmcRegHash: string | null; phoneHash: string | null }>(
    `SELECT "nmcRegHash", "phoneHash" FROM "OptOutRegistry"`
  );
  const optedPhoneHashes = new Set(
    optRes.rows.map((r) => r.phoneHash).filter((v): v is string => Boolean(v))
  );

  let savedCount = 0;
  for (const row of combined) {
    if (row.phone && optedPhoneHashes.has(hashId(row.phone))) continue;

    // Skip if already present by googlePlaceId, osmId, or normalizedName + city
    const dupRes = await pool.query<{ id: string }>(
      `SELECT id FROM "Doctor"
       WHERE ("googlePlaceId" IS NOT NULL AND "googlePlaceId" = $1)
          OR ("osmId" IS NOT NULL AND "osmId" = $2)
          OR ("normalizedName" = $3 AND lower(city) = lower($4))
       LIMIT 1`,
      [row.googlePlaceId, row.osmId, row.normalizedName, row.city]
    );
    if (dupRes.rows.length > 0) continue;

    const docId = `doc_${crypto.randomBytes(6).toString("hex")}`;
    const slug = `${makeSlug(row.fullName, row.city)}-${crypto.randomBytes(2).toString("hex")}`;
    await pool.query(
      `INSERT INTO "Doctor" (
        id, slug, "fullName", "normalizedName", city, locality, address, lat, lng,
        phone, "websiteUrl", "googlePlaceId", "osmId", "verificationStatus",
        "primarySpecialty", "specialtyConfidence", "openingHoursJson", "dataSourcesJson",
        "profileCompleteness", "isSampleData", "lastVerifiedAt", "createdAt", "updatedAt"
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9,
        $10, $11, $12, $13, $14,
        $15, $16, $17, $18,
        0.35, false, NOW(), NOW(), NOW()
      ) ON CONFLICT (slug) DO NOTHING`,
      [
        docId,
        slug,
        row.fullName,
        row.normalizedName,
        row.city,
        row.locality,
        row.address,
        row.lat,
        row.lng,
        row.phone,
        row.websiteUrl,
        row.googlePlaceId,
        row.osmId,
        row.verificationStatus,
        row.primarySpecialty,
        row.specialtyConfidence,
        row.openingHoursJson,
        row.dataSourcesJson,
      ]
    );
    savedCount += 1;
  }

  return { ok: true, sourcesUsed, savedCount };
}
