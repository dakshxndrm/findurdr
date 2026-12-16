import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import type { CareStyleTagDTO, DataSourceDTO, DoctorRecordDTO } from "./ranking";
import { buildDynamicGoogleMapsUrl } from "./doctor-display";
import { getConditionOrProcedureLabel, getSpecialtyLabel } from "./taxonomy";

const globalForPg = globalThis as unknown as {
  supabasePgPool: Pool | undefined;
};

function getConnectionConfig(): { connectionString: string; hostname: string } {
  const raw = (process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL || "").trim();
  if (!raw.startsWith("postgres")) {
    throw new Error("SUPABASE_DATABASE_URL or postgres DATABASE_URL is not configured in .env.");
  }
  // Strip sslmode from URL query so pg-connection-string doesn't override Pool ssl config
  const parsed = new URL(raw);
  parsed.searchParams.delete("sslmode");
  return { connectionString: parsed.toString(), hostname: parsed.hostname };
}

function resolveSslConfig(hostname: string): boolean | { rejectUnauthorized: true; ca?: string } {
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    return false;
  }
  const envCa = process.env.SUPABASE_SSL_CA?.trim();
  if (envCa) {
    return { rejectUnauthorized: true, ca: envCa.replace(/\\n/g, "\n") };
  }
  const caPath = path.join(process.cwd(), "supabase", "prod-ca-2021.crt");
  if (fs.existsSync(caPath)) {
    return { rejectUnauthorized: true, ca: fs.readFileSync(caPath, "utf8") };
  }
  return { rejectUnauthorized: true };
}

export function getPool(): Pool {
  if (!globalForPg.supabasePgPool) {
    const { connectionString, hostname } = getConnectionConfig();
    globalForPg.supabasePgPool = new Pool({
      connectionString,
      max: process.env.VERCEL ? 3 : 10,
      idleTimeoutMillis: process.env.VERCEL ? 20000 : 30000,
      connectionTimeoutMillis: 8000,
      ssl: resolveSslConfig(hostname),
    });
  }
  return globalForPg.supabasePgPool;
}

interface DoctorDbRow {
  id: string;
  slug: string;
  fullName: string;
  normalizedName: string;
  city: string;
  locality: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  phone: string | null;
  websiteUrl: string | null;
  bookingUrl: string | null;
  googlePlaceId: string | null;
  matchConfidence: number | null;
  imaNumber: string | null;
  imaBranch: string | null;
  nmcRegNo: string | null;
  verificationStatus: string;
  primarySpecialty: string | null;
  specialtyConfidence: number;
  subSpecialtiesJson: string;
  qualificationsJson: string;
  yearsExperience: number | null;
  consultationFee: string | null;
  practiceType: string;
  telehealthAvailable: boolean;
  bio: string | null;
  clinicName: string | null;
  openingHoursJson: string;
  dataSourcesJson: string;
  profileCompleteness: number;
  isSampleData: boolean;
  lastVerifiedAt: Date | string;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function hydrateDoctors(
  docs: DoctorDbRow[],
  maxReviewsPerDoctor?: number
): Promise<DoctorRecordDTO[]> {
  if (docs.length === 0) return [];
  const pool = getPool();
  const ids = docs.map((d) => d.id);

  const reviewQuery =
    typeof maxReviewsPerDoctor === "number" && maxReviewsPerDoctor > 0
      ? {
          text: `SELECT id, "doctorId", "authorName", rating, text, "publishedAt", source, "sourceUrl", "extractedTagsJson"
                 FROM (
                   SELECT id, "doctorId", "authorName", rating, text, "publishedAt", source, "sourceUrl", "extractedTagsJson",
                          ROW_NUMBER() OVER (PARTITION BY "doctorId" ORDER BY rating DESC, id ASC) AS rn
                   FROM "Review"
                   WHERE "doctorId" = ANY($1::text[])
                 ) ranked
                 WHERE rn <= $2`,
          values: [ids, maxReviewsPerDoctor],
        }
      : {
          text: `SELECT id, "doctorId", "authorName", rating, text, "publishedAt", source, "sourceUrl", "extractedTagsJson"
                 FROM "Review"
                 WHERE "doctorId" = ANY($1::text[])`,
          values: [ids],
        };

  const [capRes, revRes, imgRes, fbRes] = await Promise.all([
    pool.query(
      `SELECT dc.id, dc."doctorId", dc.tag, dc."tagType", dc."mentionCount", dc."positiveCount",
              ce.quote
       FROM "DoctorCapability" dc
       LEFT JOIN LATERAL (
         SELECT quote FROM "CapabilityEvidence" WHERE "capabilityId" = dc.id LIMIT 1
       ) ce ON true
       WHERE dc."doctorId" = ANY($1::text[])`,
      [ids]
    ),
    pool.query(reviewQuery.text, reviewQuery.values),
    pool.query(
      `SELECT id, "doctorId", url, source, caption
       FROM "DoctorImage"
       WHERE "doctorId" = ANY($1::text[])`,
      [ids]
    ),
    pool.query(
      `SELECT id, "doctorId", "conditionTagsJson", rating, "careSignalsJson", comment, "createdAt"
       FROM "PatientFeedback"
       WHERE "doctorId" = ANY($1::text[]) AND status = 'APPROVED'
       ORDER BY "createdAt" DESC`,
      [ids]
    ),
  ]);

  const capsByDoc = new Map<string, DoctorRecordDTO["capabilities"]>();
  for (const r of capRes.rows) {
    const list = capsByDoc.get(r.doctorId) ?? [];
    const cnt = Number(r.mentionCount ?? 1);
    const pos = Number(r.positiveCount ?? cnt);
    list.push({
      tag: r.tag,
      conditionOrProcedure: getConditionOrProcedureLabel(r.tag),
      category: r.tagType ?? "condition",
      mentionCount: cnt,
      positiveRatio: cnt > 0 ? Number((pos / cnt).toFixed(2)) : 1,
      sampleQuote: r.quote ?? null,
    });
    capsByDoc.set(r.doctorId, list);
  }

  const revsByDoc = new Map<string, DoctorRecordDTO["reviews"]>();
  for (const r of revRes.rows) {
    const list = revsByDoc.get(r.doctorId) ?? [];
    list.push({
      id: r.id,
      authorName: r.authorName,
      rating: Number(r.rating),
      text: r.text,
      publishedAt: r.publishedAt,
      source: r.source,
      sourceUrl: r.sourceUrl,
      extractedTags: safeJsonParse<string[]>(r.extractedTagsJson, []),
    });
    revsByDoc.set(r.doctorId, list);
  }

  const imgsByDoc = new Map<string, DoctorRecordDTO["images"]>();
  for (const r of imgRes.rows) {
    const list = imgsByDoc.get(r.doctorId) ?? [];
    list.push({
      id: r.id,
      url: r.url,
      source: r.source,
      caption: r.caption,
    });
    imgsByDoc.set(r.doctorId, list);
  }

  type FbAgg = {
    count: number;
    ratingSum: number;
    condCounts: Map<string, { pos: number; total: number; quote: string | null }>;
    sigCounts: Map<string, number>;
    comments: DoctorRecordDTO["reviews"];
  };
  const fbByDoc = new Map<string, FbAgg>();

  for (const r of fbRes?.rows ?? []) {
    const entry: FbAgg = fbByDoc.get(r.doctorId) ?? {
      count: 0,
      ratingSum: 0,
      condCounts: new Map(),
      sigCounts: new Map(),
      comments: [],
    };
    const rRating = Number(r.rating ?? 5);
    entry.count += 1;
    entry.ratingSum += rRating;
    const conds = safeJsonParse<string[]>(r.conditionTagsJson, []);
    const commentTxt = typeof r.comment === "string" && r.comment.trim() ? r.comment.trim() : null;
    for (const tag of conds) {
      const c = entry.condCounts.get(tag) ?? { pos: 0, total: 0, quote: null };
      c.total += 1;
      if (rRating >= 4) c.pos += 1;
      if (!c.quote && commentTxt) c.quote = commentTxt;
      entry.condCounts.set(tag, c);
    }
    for (const sig of safeJsonParse<string[]>(r.careSignalsJson, [])) {
      entry.sigCounts.set(sig, (entry.sigCounts.get(sig) ?? 0) + 1);
    }
    if (commentTxt) {
      entry.comments.push({
        id: r.id,
        authorName: "Verified Patient",
        rating: rRating,
        text: commentTxt,
        publishedAt: r.createdAt ? new Date(r.createdAt).toLocaleDateString("en-IN") : null,
        source: "patient_feedback",
        sourceUrl: null,
        extractedTags: conds,
      });
    }
    fbByDoc.set(r.doctorId, entry);
  }

  return docs.map((doc) => {
    const quals = safeJsonParse<string[]>(doc.qualificationsJson, []);
    const lastVerified =
      doc.lastVerifiedAt instanceof Date
        ? doc.lastVerifiedAt.toISOString()
        : String(doc.lastVerifiedAt);
    const dynamicMapsUrl = buildDynamicGoogleMapsUrl({
      googlePlaceId: doc.googlePlaceId,
      venueName: doc.clinicName,
      address: doc.address,
      locality: doc.locality,
      city: doc.city,
      latitude: doc.lat,
      longitude: doc.lng,
      doctorName: doc.fullName,
    });

    const fb = fbByDoc.get(doc.id);
    const fbCount = fb?.count ?? 0;
    const fbRating = fbCount > 0 && fb ? Number((fb.ratingSum / fbCount).toFixed(2)) : 0;
    // Enforce v2 Section 9.2: minimum 3 feedback entries before capability badges appear
    const fbCapabilities: DoctorRecordDTO["capabilities"] =
      fbCount >= 3 && fb
        ? Array.from(fb.condCounts.entries()).map(([tag, c]) => ({
            tag,
            conditionOrProcedure: getConditionOrProcedureLabel(tag),
            category: "condition",
            mentionCount: c.total,
            positiveRatio: c.total > 0 ? Number((c.pos / c.total).toFixed(2)) : 1,
            sampleQuote: c.quote,
          }))
        : capsByDoc.get(doc.id) ?? [];

    const watchoutSigs = new Set(["long_wait", "expensive", "rude"]);
    const fbCareTags: CareStyleTagDTO[] = fb
      ? Array.from(fb.sigCounts.entries()).map(([sig, count]) => ({
          tag: sig.replace(/_/g, " "),
          count,
          sentiment: watchoutSigs.has(sig) ? "watchout" : "positive",
        }))
      : [];

    const mergedReviews = [...(fb?.comments ?? []), ...(revsByDoc.get(doc.id) ?? [])];

    return {
      id: doc.id,
      slug: doc.slug,
      name: doc.fullName,
      qualifications: quals.length ? quals.join(", ") : null,
      yearsExperience: doc.yearsExperience,
      primarySpecialty: getSpecialtyLabel(doc.primarySpecialty),
      specialtyKey: doc.primarySpecialty ?? "general_medicine",
      specialtyConfidence: doc.specialtyConfidence,
      verificationStatus: doc.verificationStatus,
      googlePlaceId: doc.googlePlaceId ?? null,
      matchConfidence: doc.matchConfidence ?? null,
      imaNumber: doc.imaNumber ?? null,
      imaBranch: doc.imaBranch ?? null,
      clinicName: doc.clinicName ?? null,
      nmcRegNo: doc.nmcRegNo,
      profileCompleteness: doc.profileCompleteness,
      lastVerifiedAt: lastVerified,
      subSpecialties: safeJsonParse<string[]>(doc.subSpecialtiesJson, []),
      city: doc.city,
      locality: doc.locality,
      address: doc.address ?? doc.city,
      latitude: doc.lat,
      longitude: doc.lng,
      phone: doc.phone,
      websiteUrl: doc.websiteUrl,
      bookingUrl: doc.bookingUrl,
      googleMapsUrl: dynamicMapsUrl,
      bio: doc.bio,
      consultationFee: doc.consultationFee,
      practiceType: doc.practiceType,
      telehealthAvailable: doc.telehealthAvailable,
      reviewSummary: null,
      careStyleTags: fbCareTags,
      rating: fbRating,
      reviewCount: fbCount > 0 ? fbCount : mergedReviews.length,
      openingHours: safeJsonParse(doc.openingHoursJson, {}),
      isOpenNow: false,
      dataSources: safeJsonParse<DataSourceDTO[]>(doc.dataSourcesJson, []),
      isSampleData: doc.isSampleData,
      hospital: null,
      capabilities: fbCapabilities,
      reviews: mergedReviews,
      images: imgsByDoc.get(doc.id) ?? [],
    };
  });
}

export async function queryDoctorsByCity(
  city: string,
  specialtyFilter?: string | string[] | null,
  maxReviewsPerDoctor?: number
): Promise<DoctorRecordDTO[]> {
  const pool = getPool();
  const cityPattern = `%${city}%`;
  const params: unknown[] = [cityPattern];
  let sql = `SELECT * FROM "Doctor" WHERE city ILIKE $1 AND "optedOut" = false`;
  if (Array.isArray(specialtyFilter) && specialtyFilter.length > 0) {
    params.push(specialtyFilter);
    sql += ` AND "primarySpecialty" = ANY($2::text[])`;
  } else if (typeof specialtyFilter === "string" && specialtyFilter.trim()) {
    params.push(specialtyFilter.trim());
    sql += ` AND "primarySpecialty" = $2`;
  }
  const { rows } = await pool.query<DoctorDbRow>(sql, params);
  return hydrateDoctors(rows, maxReviewsPerDoctor);
}

/**
 * Retrieves specialty-matched doctors plus keyword-relevant general_medicine profiles
 * from Supabase PostgreSQL so the LLM verifier can inspect hidden specialists too.
 * Never queries DoctorPrivateContact.
 */
export async function queryCandidateDoctorsForRecommend(params: {
  city: string;
  specialtyKeys: string[];
  symptomKeywords: string[];
  limit?: number;
}): Promise<DoctorRecordDTO[]> {
  const pool = getPool();
  const cityPattern = `%${params.city.split(",")[0].trim() || "Kota"}%`;
  const maxRows = Math.max(10, Math.min(80, params.limit ?? 50));

  const cleanSpecs = Array.from(new Set(params.specialtyKeys.map((s) => s.trim()).filter(Boolean)));
  const cleanKws = Array.from(
    new Set(
      params.symptomKeywords
        .map((k) => k.replace(/[^a-z0-9\s-]/gi, " ").trim().toLowerCase())
        .filter((k) => k.length >= 3)
    )
  ).slice(0, 6);

  const sqlParams: unknown[] = [cityPattern];
  let filterClause = "";

  if (cleanSpecs.length > 0 && cleanKws.length > 0) {
    sqlParams.push(cleanSpecs);
    const specIdx = sqlParams.length;
    const kwOrParts: string[] = [];
    for (const kw of cleanKws) {
      sqlParams.push(`%${kw}%`);
      const kIdx = sqlParams.length;
      kwOrParts.push(
        `COALESCE(bio, '') ILIKE $${kIdx} OR COALESCE("subSpecialtiesJson", '') ILIKE $${kIdx} OR COALESCE("clinicName", '') ILIKE $${kIdx} OR COALESCE("qualificationsJson", '') ILIKE $${kIdx}`
      );
    }
    filterClause = `AND ("primarySpecialty" = ANY($${specIdx}::text[]) OR ("primarySpecialty" = 'general_medicine' AND (${kwOrParts.join(" OR ")})))`;
  } else if (cleanSpecs.length > 0) {
    sqlParams.push(cleanSpecs);
    filterClause = `AND "primarySpecialty" = ANY($2::text[])`;
  }

  sqlParams.push(maxRows);
  const limIdx = sqlParams.length;

  const sql = `
    SELECT * FROM "Doctor"
    WHERE city ILIKE $1 AND "optedOut" = false
      ${filterClause}
    ORDER BY
      CASE WHEN "primarySpecialty" != 'general_medicine' THEN 0 ELSE 1 END,
      "profileCompleteness" DESC,
      "specialtyConfidence" DESC,
      "fullName" ASC
    LIMIT $${limIdx}
  `;

  const { rows } = await pool.query<DoctorDbRow>(sql, sqlParams);
  return hydrateDoctors(rows, 5);
}

export async function queryDoctorByIdOrSlug(idOrSlug: string): Promise<DoctorRecordDTO | null> {
  const pool = getPool();
  const { rows } = await pool.query<DoctorDbRow>(
    `SELECT * FROM "Doctor" WHERE "optedOut" = false AND (id = $1 OR slug = $1) LIMIT 1`,
    [idOrSlug]
  );
  if (rows.length === 0) return null;
  const hydrated = await hydrateDoctors(rows);
  return hydrated[0] ?? null;
}

export async function searchDoctorsByName(
  query: string,
  city?: string | null,
  maxReviewsPerDoctor = 5
): Promise<DoctorRecordDTO[]> {
  const cleanedTokens = query
    .toLowerCase()
    .replace(/\bdr\.?\s*/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 5);

  if (cleanedTokens.length === 0) return [];

  const pool = getPool();
  const params: unknown[] = [];
  const whereParts: string[] = [`d."optedOut" = false`];

  const trimmedCity = (city || "").split(",")[0].trim();
  if (trimmedCity) {
    params.push(`%${trimmedCity}%`);
    whereParts.push(`d.city ILIKE $${params.length}`);
  }

  for (const tok of cleanedTokens) {
    params.push(`%${tok}%`);
    const pIdx = params.length;
    whereParts.push(
      `(d."fullName" ILIKE $${pIdx} OR d."normalizedName" ILIKE $${pIdx} OR COALESCE(d.locality, '') ILIKE $${pIdx} OR COALESCE(d.address, '') ILIKE $${pIdx} OR COALESCE(d."clinicName", '') ILIKE $${pIdx})`
    );
  }

  params.push(`%${cleanedTokens.join(" ")}%`);
  const phraseIdx = params.length;

  const sql = `
    SELECT d.* FROM "Doctor" d
    WHERE ${whereParts.join(" AND ")}
    ORDER BY
      CASE WHEN d."normalizedName" ILIKE $${phraseIdx} OR d."fullName" ILIKE $${phraseIdx} THEN 0 ELSE 1 END,
      d."profileCompleteness" DESC,
      d."fullName" ASC
    LIMIT 25
  `;
  const { rows } = await pool.query<DoctorDbRow>(sql, params);
  return hydrateDoctors(rows, maxReviewsPerDoctor);
}

export async function getDoctorSearchCache(
  city: string,
  cacheKey: string
): Promise<{ fetchedAt: Date; resultCount: number } | null> {
  const pool = getPool();
  const cityClean = city.split(",")[0].trim().toLowerCase() || "kota";
  const { rows } = await pool.query<{ fetchedAt: Date; resultCount: number }>(
    `SELECT "fetchedAt", "resultCount" FROM "CitySearchCache" WHERE lower(city) = $1 AND specialty = $2 LIMIT 1`,
    [cityClean, cacheKey]
  );
  return rows[0] ?? null;
}

export async function recordDoctorSearchCache(
  city: string,
  cacheKey: string,
  resultCount: number,
  sourceUsed: string
): Promise<void> {
  const pool = getPool();
  const cityClean = city.split(",")[0].trim().toLowerCase() || "kota";
  await pool.query(
    `INSERT INTO "CitySearchCache" (id, city, specialty, "sourceUsed", "resultCount", "fetchedAt")
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (city, specialty) DO UPDATE SET
       "sourceUsed" = EXCLUDED."sourceUsed",
       "resultCount" = EXCLUDED."resultCount",
       "fetchedAt" = NOW()`,
    [`cache_${crypto.randomBytes(6).toString("hex")}`, cityClean, cacheKey, sourceUsed, resultCount]
  );
}

export async function getAvailableSpecialtiesInCity(city: string): Promise<string[]> {
  const pool = getPool();
  const { rows } = await pool.query<{ primarySpecialty: string | null }>(
    `SELECT DISTINCT "primarySpecialty" FROM "Doctor" WHERE city ILIKE $1 AND "optedOut" = false`,
    [`%${city}%`]
  );
  return Array.from(new Set(rows.map((r) => getSpecialtyLabel(r.primarySpecialty)))).sort();
}

function normalizeDigitsTail(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function matchDoctorRegisteredPhone(
  storedPhones: Array<string | null | undefined>,
  candidatePhone: string
): boolean {
  const candTail = normalizeDigitsTail(candidatePhone);
  if (!candTail) return false;
  return storedPhones.some((raw) => {
    if (!raw || /x/i.test(raw)) return false;
    const storedTail = normalizeDigitsTail(raw);
    return Boolean(storedTail) && storedTail === candTail;
  });
}

export async function claimDoctorProfileInSupabase(params: {
  nmcRegNo: string;
  phone: string;
  fullName?: string;
  city?: string;
  locality?: string;
  address?: string;
  primarySpecialty?: string;
  qualifications: string[];
  consultationFee?: string;
  opdTimings?: string;
  websiteUrl?: string;
  bio?: string;
}): Promise<{ ok: true; doctorId: string } | { ok: false; error: string; status: number }> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const existingRes = await client.query<DoctorDbRow>(
      `SELECT * FROM "Doctor" WHERE UPPER("nmcRegNo") = UPPER($1) OR UPPER("imaNumber") = UPPER($1) OR phone = $2 LIMIT 1`,
      [params.nmcRegNo, params.phone]
    );
    const openingHoursJson = params.opdTimings
      ? JSON.stringify({ weekdayText: [params.opdTimings.trim()] })
      : null;
    const now = new Date();
    let doctorId: string;

    if (existingRes.rows.length > 0) {
      const ex = existingRes.rows[0];
      doctorId = ex.id;
      const privRes = await client.query<{ personalMobile: string | null }>(
        `SELECT "personalMobile" FROM "DoctorPrivateContact" WHERE "doctorId" = $1 LIMIT 1`,
        [doctorId]
      );
      const storedPhones = [ex.phone, privRes.rows[0]?.personalMobile];
      const hasVerifiedContact = storedPhones.some((p) => Boolean(p && !/x/i.test(p) && p.replace(/\D/g, "").length >= 7));
      if (hasVerifiedContact && !matchDoctorRegisteredPhone(storedPhones, params.phone)) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          error:
            "Phone number does not match the doctor's registered contact on file. Contact support for manual verification.",
          status: 403,
        };
      }
      await client.query(
        `UPDATE "Doctor" SET
          "fullName" = COALESCE($1, "fullName"),
          "nmcRegNo" = $2,
          phone = $3,
          locality = COALESCE($4, locality),
          address = COALESCE($5, address),
          "primarySpecialty" = COALESCE($6, "primarySpecialty"),
          "qualificationsJson" = COALESCE($7, "qualificationsJson"),
          "consultationFee" = COALESCE($8, "consultationFee"),
          "websiteUrl" = COALESCE($9, "websiteUrl"),
          bio = COALESCE($10, bio),
          "openingHoursJson" = COALESCE($11, "openingHoursJson"),
          "claimedByDoctor" = true,
          "verificationStatus" = 'SELF_CLAIMED',
          "verifiedAt" = $12,
          "lastVerifiedAt" = $12,
          "isSampleData" = false,
          "updatedAt" = $12
        WHERE id = $13`,
        [
          params.fullName?.trim() || null,
          params.nmcRegNo,
          params.phone,
          params.locality?.trim() || null,
          params.address?.trim() || null,
          params.primarySpecialty || null,
          params.qualifications.length ? JSON.stringify(params.qualifications) : null,
          params.consultationFee?.trim() || null,
          params.websiteUrl?.trim() || null,
          params.bio?.trim() || null,
          openingHoursJson,
          now,
          doctorId,
        ]
      );
    } else {
      const fullName = (params.fullName || "").trim();
      if (!fullName) {
        await client.query("ROLLBACK");
        return {
          ok: false,
          error: "Full name is required to create a new claimed profile.",
          status: 400,
        };
      }
      doctorId = `doc_${crypto.randomBytes(6).toString("hex")}`;
      const normName = fullName
        .toLowerCase()
        .replace(/\bdr\.?\s*/g, "")
        .replace(/[^a-z0-9\s]/g, "")
        .trim();
      const slug = `${normName.replace(/\s+/g, "-")}-${Date.now().toString(36)}`;
      await client.query(
        `INSERT INTO "Doctor" (
          id, slug, "fullName", "normalizedName", city, locality, address, phone,
          "nmcRegNo", "primarySpecialty", "specialtyConfidence", "qualificationsJson",
          "consultationFee", "websiteUrl", bio, "openingHoursJson",
          "claimedByDoctor", "verificationStatus", "verifiedAt", "lastVerifiedAt",
          "dataSourcesJson", "isSampleData", "createdAt", "updatedAt"
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, 0.95, $11,
          $12, $13, $14, $15,
          true, 'SELF_CLAIMED', $16, $16,
          $17, false, $16, $16
        )`,
        [
          doctorId,
          slug,
          fullName,
          normName,
          (params.city || "Kota").split(",")[0].trim(),
          params.locality?.trim() || null,
          params.address?.trim() || "Kota, Rajasthan",
          params.phone,
          params.nmcRegNo,
          params.primarySpecialty || "general_medicine",
          JSON.stringify(params.qualifications),
          params.consultationFee?.trim() || null,
          params.websiteUrl?.trim() || null,
          params.bio?.trim() || null,
          openingHoursJson || "{}",
          now,
          JSON.stringify([{ source: "doctor_claim", label: "Doctor Self-Claimed" }]),
        ]
      );
    }

    await client.query(
      `INSERT INTO "FieldEvidence" (id, "doctorId", field, value, source, confidence, "capturedAt")
       VALUES ($1, $2, 'selfClaimProfile', $3, 'doctor_claim', 1.0, $4)`,
      [
        `ev_${crypto.randomBytes(6).toString("hex")}`,
        doctorId,
        JSON.stringify({
          nmcRegNo: params.nmcRegNo,
          phone: params.phone,
          consultationFee: params.consultationFee,
          opdTimings: params.opdTimings,
        }),
        now,
      ]
    );

    await client.query("COMMIT");
    return { ok: true, doctorId };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function queueOptOutRequestInSupabase(params: {
  nmcRegNo: string;
  phone: string;
  reason: string;
}): Promise<{ queueId: string; matchedDoctorId: string | null }> {
  const pool = getPool();
  const clauses: string[] = [];
  const vals: string[] = [];
  if (params.nmcRegNo) {
    vals.push(params.nmcRegNo);
    clauses.push(`("nmcRegNo" = $${vals.length} OR "imaNumber" = $${vals.length})`);
  }
  if (params.phone) {
    vals.push(params.phone);
    clauses.push(`phone = $${vals.length}`);
  }
  let matchedDoctorId: string | null = null;
  if (clauses.length > 0) {
    const matchRes = await pool.query<{ id: string }>(
      `SELECT id FROM "Doctor" WHERE ${clauses.join(" OR ")} LIMIT 1`,
      vals
    );
    matchedDoctorId = matchRes.rows[0]?.id ?? null;
  }

  const queueId = `rq_${crypto.randomBytes(6).toString("hex")}`;
  const notePayload = JSON.stringify({
    nmcRegNo: params.nmcRegNo || null,
    phone: params.phone || null,
    reason: params.reason,
  });
  await pool.query(
    `INSERT INTO "ReviewQueue" (id, "doctorId", reason, status, note, "createdAt")
     VALUES ($1, $2, 'OPT_OUT_REQUEST', 'PENDING', $3, NOW())`,
    [queueId, matchedDoctorId ?? "unmatched", notePayload]
  );
  return { queueId, matchedDoctorId };
}

export async function recordOptOutInSupabase(params: {
  nmcRegNo: string;
  phone: string;
  nmcHash: string | null;
  phoneHash: string | null;
  reason: string;
}): Promise<number> {
  const pool = getPool();
  await pool.query(
    `INSERT INTO "OptOutRegistry" (id, "nmcRegHash", "phoneHash", reason, "createdAt")
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT DO NOTHING`,
    [`opt_${crypto.randomBytes(6).toString("hex")}`, params.nmcHash, params.phoneHash, params.reason]
  );

  const clauses: string[] = [];
  const vals: string[] = [];
  if (params.nmcRegNo) {
    vals.push(params.nmcRegNo);
    clauses.push(`("nmcRegNo" = $${vals.length} OR "imaNumber" = $${vals.length})`);
  }
  if (params.phone) {
    vals.push(params.phone);
    clauses.push(`phone = $${vals.length}`);
  }
  if (clauses.length === 0) return 0;

  const res = await pool.query(
    `UPDATE "Doctor" SET "optedOut" = true, "updatedAt" = NOW() WHERE ${clauses.join(" OR ")}`,
    vals
  );
  return res.rowCount ?? 0;
}

export async function listReviewQueueFromSupabase() {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT rq.id, rq."doctorId", rq.reason, rq.status, rq.note, rq."createdAt",
            d."fullName", d.city, d."primarySpecialty", d."verificationStatus"
     FROM "ReviewQueue" rq
     LEFT JOIN "Doctor" d ON d.id = rq."doctorId"
     ORDER BY rq."createdAt" DESC
     LIMIT 100`
  );
  return rows.map((r) => ({
    id: r.id,
    doctorId: r.doctorId,
    reason: r.reason,
    status: r.status,
    note: r.note,
    createdAt: r.createdAt,
    doctor: r.fullName
      ? {
          fullName: r.fullName,
          city: r.city,
          primarySpecialty: r.primarySpecialty,
          verificationStatus: r.verificationStatus,
        }
      : null,
  }));
}

export async function updateReviewQueueInSupabase(
  id: string,
  status: "APPROVED" | "REJECTED",
  note?: string
) {
  const pool = getPool();
  const { rows } = await pool.query<{
    id: string;
    doctorId: string;
    reason: string;
    status: string;
    note: string | null;
  }>(
    `UPDATE "ReviewQueue" SET status = $1, note = COALESCE($2, note) WHERE id = $3 RETURNING *`,
    [status, note ?? null, id]
  );
  const item = rows[0] ?? null;
  if (item && status === "APPROVED" && item.reason === "OPT_OUT_REQUEST") {
    let parsed: { nmcRegNo?: string | null; phone?: string | null; reason?: string } = {};
    try {
      if (item.note) parsed = JSON.parse(item.note);
    } catch {
      parsed = {};
    }
    const nmc = (parsed.nmcRegNo || "").trim();
    const phone = (parsed.phone || "").trim();
    await recordOptOutInSupabase({
      nmcRegNo: nmc,
      phone,
      nmcHash: nmc ? crypto.createHash("sha256").update(nmc.toLowerCase()).digest("hex") : null,
      phoneHash: phone ? crypto.createHash("sha256").update(phone.toLowerCase()).digest("hex") : null,
      reason: parsed.reason || "Admin-approved opt-out request",
    });
    if (item.doctorId && item.doctorId !== "unmatched") {
      await pool.query(
        `UPDATE "Doctor" SET "optedOut" = true, "updatedAt" = NOW() WHERE id = $1`,
        [item.doctorId]
      );
    }
  }
  return item;
}

export async function submitPatientFeedbackInSupabase(params: {
  doctorId: string;
  conditionTags: string[];
  rating: number;
  careSignals: string[];
  comment: string | null;
  deviceHash: string;
}): Promise<
  | { ok: true; feedbackId: string; moderationStatus: "APPROVED" | "PENDING" }
  | { ok: false; error: string; status: number }
> {
  const pool = getPool();

  // Check doctor exists & not opted out
  const docRes = await pool.query<{ id: string }>(
    `SELECT id FROM "Doctor" WHERE id = $1 AND "optedOut" = false LIMIT 1`,
    [params.doctorId]
  );
  if (docRes.rows.length === 0) {
    return { ok: false, error: "Doctor not found.", status: 404 };
  }

  // Enforce 1 feedback per doctor per device per 90 days
  const dupRes = await pool.query<{ id: string }>(
    `SELECT id FROM "PatientFeedback"
     WHERE "doctorId" = $1 AND "deviceHash" = $2
       AND "createdAt" > NOW() - INTERVAL '90 days'
     LIMIT 1`,
    [params.doctorId, params.deviceHash]
  );
  if (dupRes.rows.length > 0) {
    return {
      ok: false,
      error: "You have already submitted feedback for this doctor within the last 90 days.",
      status: 429,
    };
  }

  const feedbackId = `fb_${crypto.randomBytes(6).toString("hex")}`;
  // Structured tag/rating feedback without free-text comment is immediately approved;
  // comments go to moderation queue first per v2 Section 9.1.
  const moderationStatus: "APPROVED" | "PENDING" = params.comment ? "PENDING" : "APPROVED";

  await pool.query(
    `INSERT INTO "PatientFeedback"
      (id, "doctorId", "conditionTagsJson", rating, "careSignalsJson", comment, "deviceHash", status, "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
    [
      feedbackId,
      params.doctorId,
      JSON.stringify(params.conditionTags),
      params.rating,
      JSON.stringify(params.careSignals),
      params.comment,
      params.deviceHash,
      moderationStatus,
    ]
  );

  return { ok: true, feedbackId, moderationStatus };
}

export async function listPendingFeedbackFromSupabase() {
  const pool = getPool();
  const { rows } = await pool.query(
    `SELECT pf.id, pf."doctorId", pf."conditionTagsJson", pf.rating, pf."careSignalsJson", pf.comment, pf.status, pf."createdAt",
            d."fullName"
     FROM "PatientFeedback" pf
     LEFT JOIN "Doctor" d ON d.id = pf."doctorId"
     WHERE pf.status = 'PENDING'
     ORDER BY pf."createdAt" DESC
     LIMIT 100`
  );
  return rows;
}

export async function moderatePatientFeedbackInSupabase(
  id: string,
  status: "APPROVED" | "REJECTED"
) {
  const pool = getPool();
  const { rows } = await pool.query(
    `UPDATE "PatientFeedback" SET status = $1 WHERE id = $2 RETURNING id, status`,
    [status, id]
  );
  return rows[0] ?? null;
}

export async function getHealthSummary(): Promise<{
  doctorCount: number;
  cities: Array<{ city: string; count: number }>;
}> {
  const pool = getPool();
  const { rows } = await pool.query<{ city: string; count: number }>(
    `SELECT city, COUNT(*)::int AS count
     FROM "Doctor"
     WHERE "optedOut" = false
     GROUP BY city
     ORDER BY count DESC`
  );
  const doctorCount = rows.reduce((sum, r) => sum + Number(r.count || 0), 0);
  return { doctorCount, cities: rows };
}
