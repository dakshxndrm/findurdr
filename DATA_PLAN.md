# FindUrDr: Data Quality Upgrade & Recommendation Engine Spec

> **Audience:** AI coding agent working inside the existing FindUrDr repo (see `PLAN.md`).
> **Goal:** Upgrade data collection so doctor records are verified, complete and trustworthy, then upgrade the recommendation logic so users get explainable, safe doctor matches.
> **First test city:** Kota, Rajasthan, India. Everything must be city-agnostic (no hard-coded Kota logic outside config/seed files).

Read `PLAN.md` first. This document EXTENDS it. Where they conflict, this document wins for the data pipeline and ranking sections.

---

## 0. Ground Rules for the Agent

1. **Do not break existing structure.** Keep Next.js 15 + TypeScript + Prisma on the web side, Python 3.14 under `collector/`.
2. **Work phase by phase** (Section 12). Finish, test and commit one phase before starting the next. Ask the user before skipping a phase.
3. **No scraping of Practo, Justdial, Lybrate, 1mg, Apollo247 or similar aggregators.** They forbid it in their ToS. Do not add adapters for them.
4. **Respect `robots.txt`, rate-limit (min 2 s between requests per host), set a clear User-Agent** (`FindUrDrBot/0.1 (contact: <email from env>)`).
5. **No secrets in code.** All keys come from `.env` (`GOOGLE_PLACES_API_KEY`, `GEMINI_API_KEY`, `SERPAPI_KEY`, etc.). Provide `.env.example`.
6. **Every stored fact has provenance:** `source`, `sourceUrl`, `confidence` (0 to 1), `lastVerifiedAt`.
7. **Never fabricate data.** If a field is unknown, store `null`. LLM output must be schema-validated, and any value the LLM cannot ground in the source text is dropped.
8. **Write tests** (`pytest` for Python, `vitest` for TS) for every new module.
9. **Keep the app working offline** with `seed_kota.py` data when no API keys are present.
10. **Medical safety first:** see Section 10. These requirements are non-negotiable.

---

## 1. Problem Statement

Current plan relies heavily on Google Maps. In India, Google listings often:
- have category "Doctor" or "Clinic" with no real specialty,
- lack degrees (MBBS, MD, MS, DM, MCh, DNB, BDS, MDS),
- lack hospital affiliation and OPD timings,
- expose only 5 reviews per place through the official API,
- may include unverified or fake listings.

**Fix:** Use a layered pipeline where **official registries establish identity and qualification**, **hospital/clinic sites add roster and timings**, **Google adds location/rating/hours**, **reviews add what the doctor actually treats**, and **humans verify** the top records.

---

## 2. Source Priority (Trust Order)

When sources disagree on a field, use the highest-trust source. Store the losing values in `FieldEvidence` for audit.

| Priority | Source | Trusted for |
|---|---|---|
| 1 | Doctor self-claimed + verified profile | timings, contact, bio, services |
| 2 | NMC Indian Medical Register / Rajasthan Medical Council | identity, registration no., qualification, council, year |
| 3 | ABDM HPR / HFR (Healthcare Professionals / Facility Registry) | official IDs, facility links, specialty |
| 4 | Hospital / clinic official websites | roster, department, OPD timings, affiliation |
| 5 | Manual gold set (team phone/WhatsApp verified) | anything the team verified, with date |
| 6 | Google Places API (New) | lat/lng, phone, rating, hours, photos, reviews |
| 7 | OpenStreetMap Overpass | fallback location and facility type |
| 8 | LLM-inferred from reviews | inferred sub-specialty and treated conditions (always labelled "inferred") |

**Field rules:**
- `specialty`: priority is NMC/ABDM degree, then hospital roster, then website, then review inference. Never trust Google category alone.
- `qualifications`: only from priority 1 to 5. Never from reviews.
- `phone`, `openingHours`: most recently verified wins; Google is fine as fallback.

---

## 3. Database Changes (Prisma)

Extend `prisma/schema.prisma`. Keep SQLite for dev but avoid SQLite-only features so a switch to Postgres works. Add a `provider` note in README for Postgres + PostGIS later.

### 3.1 New or changed models

```prisma
model Doctor {
  id                 String   @id @default(cuid())
  fullName           String
  normalizedName     String            // lowercase, no "dr.", no punctuation; used for dedup
  city               String
  locality           String?
  address            String?
  lat                Float?
  lng                Float?
  phone              String?           // E.164 normalized, e.g. +9174XXXXXXXX
  email              String?
  websiteUrl         String?
  bookingUrl         String?
  googlePlaceId      String?  @unique
  osmId              String?
  nmcRegNo           String?
  councilName        String?           // e.g. "Rajasthan Medical Council"
  abdmHprId          String?
  verificationStatus VerificationStatus @default(UNVERIFIED)
  verifiedAt         DateTime?
  primarySpecialty   String?           // canonical taxonomy key, see Section 6
  specialtyConfidence Float   @default(0)
  qualifications     String[]          // use Json on SQLite: ["MBBS","MS Ortho"]
  languages          String?           // JSON list e.g. ["Hindi","English"]
  bio                String?
  profileCompleteness Float  @default(0) // 0..1, computed
  claimedByDoctor    Boolean @default(false)
  optedOut           Boolean @default(false)   // honour removal requests
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  hospitals          DoctorHospital[]
  capabilities       DoctorCapability[]
  reviews            Review[]
  images             DoctorImage[]
  schedule           OpdSlot[]
  evidence           FieldEvidence[]
  scores             DoctorScore?
  @@index([city, primarySpecialty])
  @@index([normalizedName, city])
}

enum VerificationStatus {
  NMC_VERIFIED        // registration number found and name matches
  HOSPITAL_LISTED     // appears on an official hospital roster
  SELF_CLAIMED        // doctor verified phone OTP + NMC no.
  GOOGLE_ONLY         // only a Google/OSM listing
  UNVERIFIED
}

model DoctorHospital {
  doctorId   String
  hospitalId String
  role       String?   // "Consultant", "Visiting", "Owner"
  department String?
  source     String
  doctor     Doctor   @relation(fields: [doctorId], references: [id])
  hospital   Hospital @relation(fields: [hospitalId], references: [id])
  @@id([doctorId, hospitalId])
}

model OpdSlot {
  id         String  @id @default(cuid())
  doctorId   String
  hospitalId String?
  dayOfWeek  Int     // 0=Sun..6=Sat
  startMin   Int     // minutes from midnight
  endMin     Int
  source     String
  verifiedAt DateTime?
  doctor     Doctor  @relation(fields: [doctorId], references: [id])
}

model FieldEvidence {
  id          String   @id @default(cuid())
  doctorId    String
  field       String            // "primarySpecialty", "phone", ...
  value       String
  source      String            // "nmc","hospital_site","google","review_llm","manual"
  sourceUrl   String?
  confidence  Float
  capturedAt  DateTime @default(now())
  doctor      Doctor   @relation(fields: [doctorId], references: [id])
  @@index([doctorId, field])
}

model DoctorCapability {
  id          String  @id @default(cuid())
  doctorId    String
  tag         String            // taxonomy key, e.g. "knee_replacement"
  tagType     String            // "condition" | "procedure"
  mentionCount Int
  positiveCount Int
  negativeCount Int
  confidence  Float
  doctor      Doctor  @relation(fields: [doctorId], references: [id])
  evidence    CapabilityEvidence[]
  @@unique([doctorId, tag])
}

model CapabilityEvidence {
  id           String @id @default(cuid())
  capabilityId String
  reviewId     String
  quote        String           // short excerpt (<= 200 chars) from the review
  capability   DoctorCapability @relation(fields: [capabilityId], references: [id])
}

model DoctorScore {
  doctorId           String @id
  capabilityScore    Float   // 0..100
  trustScore         Float
  transparencyScore  Float
  availabilityScore  Float
  computedAt         DateTime @default(now())
  doctor             Doctor @relation(fields: [doctorId], references: [id])
}

model ReviewQueue {                // human-in-the-loop
  id        String @id @default(cuid())
  doctorId  String
  reason    String               // "low_confidence_specialty","name_conflict","no_nmc_match"
  status    String @default("PENDING") // PENDING | APPROVED | REJECTED
  note      String?
  createdAt DateTime @default(now())
}
```

Update `Review` to include: `source`, `externalId`, `language` (`en`/`hi`/`hinglish`), `rating`, `text`, `publishedAt`, `analyzedAt`.

Run `prisma migrate dev` and provide a migration note. Do not delete existing data without asking.

---

## 4. Python Collector Upgrades (`collector/`)

### 4.1 New folder layout (additions only)

```text
collector/
├── config.py                  # env loading, city configs (bbox, localities), rate limits
├── models.py                  # Pydantic models: RawDoctor, ExtractedDoctor, ReviewTag, ...
├── sources/
│   ├── nmc_register.py        # NEW: NMC / state council lookup + verification
│   ├── abdm_hpr.py            # NEW: ABDM HPR/HFR adapter (sandbox/official API)
│   ├── hospital_roster.py     # NEW: generic LLM-based roster extractor (replaces hand parsers)
│   ├── google_places.py       # EXISTING: harden, add field masks + place_id-first caching
│   ├── osm_overpass.py        # EXISTING
│   └── manual_import.py       # NEW: import team-verified CSV/Sheet (gold set)
├── enrich/
│   ├── website_scraper.py     # EXISTING: add Playwright fallback for JS pages
│   ├── llm_extract.py         # NEW: schema-constrained LLM extraction helper
│   ├── review_summarizer.py   # EXISTING: rewrite per Section 7
│   └── specialty_resolver.py  # NEW: decides primarySpecialty with confidence
├── resolve/
│   ├── normalize.py           # NEW: names, phones (E.164), addresses
│   ├── dedupe.py              # NEW: entity resolution
│   └── merge.py               # NEW: field-level merge using source priority
├── quality/
│   ├── completeness.py        # NEW: profileCompleteness calculation
│   ├── validators.py          # NEW: reject/flag bad records
│   └── review_queue.py        # NEW: pushes uncertain records to ReviewQueue
├── pipeline.py                # EXISTING: rewire as staged pipeline (Section 4.3)
└── tests/
```

### 4.2 Source adapters: requirements

**`nmc_register.py`**
- Input: doctor name (+ optional state, specialty). Output: list of candidate matches with `regNo`, `councilName`, `qualifications`, `regYear`, `matchScore`.
- Use Playwright (headless) against the public NMC "Indian Medical Register" search and/or the Rajasthan Medical Council search. Handle CAPTCHA by **stopping and queueing for manual verification**, never by bypassing it.
- Matching: name similarity (`rapidfuzz.token_sort_ratio >= 90`) AND (state = Rajasthan OR council matches city's state). If multiple candidates, mark `ambiguous` and push to `ReviewQueue`.
- On a unique match: set `nmcRegNo`, `councilName`, `qualifications`, `verificationStatus = NMC_VERIFIED`, add `FieldEvidence` rows.
- Cache results by `normalizedName + state` for 30 days.
- Make the adapter swappable: define `class RegistryAdapter(Protocol)` so a future official API can replace scraping.

**`abdm_hpr.py`**
- Implement against ABDM sandbox/official HPR and HFR APIs behind a feature flag `ENABLE_ABDM`. If no credentials, the adapter returns empty and logs once. Document in README how to apply for ABDM access.

**`hospital_roster.py`** (most important enrichment)
- Input: hospital doctor-directory URLs from `collector/config/hospitals_<city>.yaml` (name, url, optional selectors, OPD page url).
- Steps: fetch with `httpx`; if content is empty/JS-rendered, retry with Playwright; clean with `trafilatura`; split long pages into chunks (<= 6k tokens); call `llm_extract.py` with the roster schema; merge chunks; dedupe.
- Roster schema (Pydantic):
  ```python
  class RosterDoctor(BaseModel):
      full_name: str
      department: str | None
      designation: str | None
      qualifications: list[str] = []
      opd_timings: list[OpdTiming] = []   # day, start, end (24h)
      experience_years: int | None = None
      photo_url: HttpUrl | None = None
      source_snippet: str                 # exact text span the data came from
  ```
- **Grounding check:** reject any field whose value does not appear (fuzzy) inside `source_snippet`. Store `source_snippet` in `FieldEvidence`.
- Seed `hospitals_kota.yaml` with: Sudha Hospital, Maitri Hospital, Kota Heart Institute, Bharat Vikas Parishad, Jaiswal Hospital, Mittal Hospital, NMCH/MBS listings, and any others the agent can confirm exist from public search. **Verify each URL is live before adding; do not invent URLs.**

**`google_places.py`**
- Use **Places API (New)** with **field masks** (only request needed fields to control cost).
- Search queries are generated from the taxonomy x localities grid (Section 6) with pagination.
- **Compliance:** store `googlePlaceId` permanently; for other Google-provided content (reviews, ratings, photos) store with `fetchedAt` and re-fetch when older than 30 days. Add a comment and README note explaining this and linking the current Google Maps Platform terms for the user to review. Do not scrape Google Maps HTML.
- Optional adapter `serpapi_reviews.py` for deeper review pagination, behind `ENABLE_SERPAPI`. Document that it is a paid third-party service and the user must review its terms.

**`manual_import.py`**
- Import a CSV exported from the team's Google Sheet. Columns: `full_name, specialty, qualifications, nmc_reg_no, clinic_name, address, locality, phone, opd_timings, hospital, website, verified_by, verified_on, notes`.
- Rows from this source set `verificationStatus` per evidence available and `confidence = 0.95`, and **override** lower-priority sources per Section 2.
- Provide `collector/templates/gold_set_template.csv`.

### 4.3 Pipeline stages (rewrite `pipeline.py`)

```text
python -m collector.pipeline run --city kota --stages all
python -m collector.pipeline run --city kota --stages discover,registry
python -m collector.pipeline status --city kota
```

Stages (each idempotent and resumable; store stage state in DB or `.pipeline_state.json`):

1. **discover**: Google Places + OSM + manual import produce `RawDoctor` rows.
2. **normalize**: names, phones (E.164 via `phonenumbers`), addresses, locality mapping.
3. **dedupe**: Section 5.
4. **registry**: NMC / ABDM verification.
5. **roster**: hospital roster extraction and affiliation linking.
6. **website**: doctor/clinic site enrichment (JSON-LD `Physician`/`MedicalClinic`, OpenGraph, images validated: HTTP 200, min 200x200).
7. **reviews**: collect and analyze reviews (Section 7).
8. **specialty**: `specialty_resolver.py` sets `primarySpecialty` with confidence.
9. **quality**: completeness score, validators, push uncertain items to `ReviewQueue`.
10. **score**: compute `DoctorScore` (Section 9).
11. **export report**: write `reports/<city>_data_quality.md` (Section 8).

Each stage logs counts: in / out / skipped / flagged.

---

## 5. Entity Resolution (Dedupe & Merge)

Goal: one `Doctor` row per real person, even if listed under a hospital, a clinic and Google.

**Blocking keys:** `(city, first 4 chars of normalizedName)`, plus phone match, plus `googlePlaceId`.

**Match rules (any = candidate merge, scored):**
- Same E.164 phone: +0.5
- `token_sort_ratio(name) >= 88`: +0.3
- Geo distance < 100 m (haversine): +0.2
- Same NMC reg no: auto-merge (score 1.0)
- Same hospital + name ratio >= 92: +0.4

Thresholds: `>= 0.8` auto-merge; `0.5 to 0.8` push to `ReviewQueue` as `possible_duplicate`; `< 0.5` keep separate.

**Name normalization:** lowercase, strip `dr`, `dr.`, `prof`, `mr`, `mrs`, degrees in name (`MBBS`, `MD`...), punctuation, extra spaces; transliterate Devanagari if present.

**Clinic vs. doctor:** Google often lists a clinic name ("Sharma Ortho Clinic"). Keep a `Clinic` concept via `Hospital` with `type = CLINIC`. Link doctor(s) to it. Do not create a fake doctor named after a clinic: if no person name can be extracted, create the facility only and flag `needs_doctor_name`.

**Merge:** field-by-field using the source priority table. Log every overwritten value into `FieldEvidence`. Merging must be reversible: keep `mergedFromIds` JSON on the surviving record.

Consider `splink` only if rapidfuzz rules prove too weak. Start with rapidfuzz.

---

## 6. Specialty Taxonomy & Resolver

Create `shared/taxonomy.json` (single source of truth used by Python AND TypeScript):

```json
{
  "specialties": {
    "orthopedics": {
      "label": "Orthopedics",
      "aliases_en": ["orthopaedic", "ortho", "bone doctor", "joint surgeon"],
      "aliases_hi": ["हड्डी रोग विशेषज्ञ", "haddi ka doctor"],
      "degrees": ["MS Ortho", "D.Ortho", "DNB Ortho", "MCh Ortho"],
      "conditions": ["knee_pain", "back_pain", "fracture", "sciatica"],
      "procedures": ["knee_replacement", "hip_replacement", "arthroscopy"]
    }
  },
  "conditions": { "knee_pain": { "label": "Knee pain", "hinglish": ["ghutne me dard"], "specialties": ["orthopedics"] } },
  "procedures": { }
}
```

Required specialties (min): general_medicine, cardiology, orthopedics, dermatology, pediatrics, gynecology_obstetrics, ent, dentistry, ophthalmology, neurology, gastroenterology, urology, psychiatry, pulmonology, endocrinology, nephrology, general_surgery, oncology, physiotherapy, ayush (Ayurveda/Homeopathy as separate, clearly labelled).

**`specialty_resolver.py` logic:**
1. Degree-based: map qualifications (e.g. `MD Dermatology`, `DM Cardiology`, `MS ENT`, `MDS Endodontics`) to specialty. Confidence 0.95.
2. Hospital department label. Confidence 0.85.
3. Website text / JSON-LD `medicalSpecialty`. Confidence 0.75.
4. Name/clinic keywords (e.g. "Heart Care", "Skin Clinic"). Confidence 0.6.
5. Review-inferred (Section 7). Confidence <= 0.6 and labelled `inferred`.
6. Google category only as last resort: 0.3.

Pick the highest-confidence result. If top two disagree and both >= 0.6, set `primarySpecialty` to the higher one and add `ReviewQueue: specialty_conflict`.
A **general physician (MBBS only)** must NOT be labelled as a specialist.

---

## 7. Review Intelligence (rewrite `review_summarizer.py`)

**Input:** all stored reviews for a doctor (English, Hindi, Hinglish).

**Process:**
1. Detect language (simple heuristic + `langdetect`; treat Roman-script Hindi as `hinglish`).
2. Batch reviews (<= 20 per LLM call) and use schema-constrained extraction:
   ```python
   class ReviewExtraction(BaseModel):
       review_id: str
       conditions: list[str]      # taxonomy keys ONLY, from the allowed list passed in the prompt
       procedures: list[str]      # taxonomy keys ONLY
       sentiment: Literal["positive","neutral","negative"]
       care_signals: list[Literal["listens_patiently","clear_explanation","honest_minimal_tests",
                                  "clean_clinic","long_wait","expensive","rude","good_follow_up"]]
       quote: str                 # verbatim span from the review, <= 200 chars, supporting the tags
   ```
3. **Grounding check:** `quote` must be a substring (fuzzy >= 0.9) of the review text; otherwise drop that extraction.
4. **Taxonomy-only tags.** Anything outside the allowed taxonomy is discarded (prevents tag explosion and hallucination).
5. Aggregate into `DoctorCapability` with `mentionCount`, `positiveCount`, `negativeCount`, `confidence`.
   - `confidence = min(1, mentionCount / 5) * (positiveCount / max(1, mentionCount))`
6. Store `CapabilityEvidence` quotes (top 3 per capability) so the UI can show real excerpts.
7. **Minimum evidence rule:** show a capability badge only if `mentionCount >= 2` AND at least 1 evidence quote. Doctors with fewer than 5 total reviews get **no capability score** (see Section 9 cold-start).
8. Skip or down-weight suspicious reviews: identical text across doctors, burst of 5-star reviews in one day, reviews < 15 characters.

**LLM provider:** default Gemini Flash via `GEMINI_API_KEY`; abstract behind `LLMClient` interface so Claude API or another provider can be swapped. Add a deterministic **keyword-dictionary fallback** (English + Hinglish) when no key is present.

**Cost control:** cache by `hash(review_text + prompt_version)`; never re-analyze unchanged reviews.

---

## 8. Data Quality System

### 8.1 Completeness score (`quality/completeness.py`)
`profileCompleteness` (0 to 1) weighted:
- name 0.10, specialty 0.15, qualifications 0.15, NMC verified 0.15, phone 0.10, address+geo 0.10, OPD schedule 0.10, website 0.05, photo 0.05, hospital link 0.05.

### 8.2 Validators (`quality/validators.py`)
Reject or flag:
- Missing name or city: reject.
- Name that looks like a business only: flag `needs_doctor_name`.
- Invalid phone: null it, keep record.
- Lat/lng outside city bounding box by > 25 km: flag.
- Qualification string that is not in a known list: flag for review.
- OPD slot with end <= start: drop slot.
- Duplicate phone shared by > 5 doctors: flag (likely a hospital switchboard, not a personal number).

### 8.3 Data quality report
Generate `reports/<city>_data_quality.md` after each run:
- Total doctors, per specialty counts
- % by `verificationStatus`
- % with qualifications, OPD timings, phone, photo
- Doctors with 0 reviews / < 5 reviews
- Open `ReviewQueue` items by reason
- Top 20 doctors needing manual verification (highest expected traffic specialties first)

### 8.4 Freshness
- `lastVerifiedAt` per record. Records older than 90 days show "Details last checked on <date>" in the UI and get queued for re-crawl.
- Weekly job: `python -m collector.pipeline run --city kota --stages discover,website,reviews,score`. Provide a GitHub Actions workflow file (`.github/workflows/refresh.yml`) with `workflow_dispatch` + weekly cron, using repository secrets.

### 8.5 Manual verification workflow
- `ReviewQueue` is exposed via a simple CLI: `python -m collector.review_cli` (list, approve, reject, edit).
- Optional: admin page `/admin/review` (protected by env-var password) listing queue items. Phase 5 only.
- Provide `docs/MANUAL_VERIFICATION.md`: step-by-step for a human calling a clinic to verify name, specialty, timings, fee, and recording `verified_by` and `verified_on`.

### 8.6 Doctor self-claim (Phase 5)
- Page `/claim`: doctor enters NMC reg no. + phone, receives OTP (use a pluggable provider interface; implement a console/mock provider by default, document Twilio/MSG91 as options).
- After verification: `claimedByDoctor = true`, `verificationStatus = SELF_CLAIMED`, doctor can edit timings, bio, services, photo, fees.
- Edits are audited in `FieldEvidence` with `source = "doctor_claim"`.
- `/remove-my-profile` flow sets `optedOut = true`; opted-out doctors are excluded everywhere and not re-created by the pipeline (keep a hash of `nmcRegNo`/phone to prevent re-ingest).

---

## 9. Recommendation Engine (`src/lib/ranking.ts` + `src/lib/recommend.ts`)

### 9.1 Pipeline
```text
user answers
  -> 1. emergency red-flag check (clinical-triage.ts)  [STOP if emergency]
  -> 2. specialty + condition resolution (taxonomy, English/Hinglish, optional LLM for free text)
  -> 3. hard filters
  -> 4. verification gate
  -> 5. scoring
  -> 6. diversity re-rank
  -> 7. explanation generation
  -> 8. response (top N + alternatives)
```

### 9.2 Hard filters (drop candidates)
- `optedOut = true`
- specialty not in {primary, secondary} specialties for the user's concern
- city mismatch; if a locality is chosen and the doctor is farther than a configurable radius (default 8 km, expand to city-wide if fewer than 5 results)
- care setting mismatch (clinic vs hospital OPD vs telehealth) when user chose a specific one
- "Need care today" selected: require `openNow` OR an OPD slot today; if none, show nearest emergency-capable hospitals instead and say so

### 9.3 Verification gate
- Rank `NMC_VERIFIED`, `SELF_CLAIMED`, `HOSPITAL_LISTED` first.
- `GOOGLE_ONLY` and `UNVERIFIED` allowed only after verified ones, with a visible "Not independently verified" badge. If a specialty has fewer than 3 verified doctors in the area, include unverified ones but keep the badge.

### 9.3b Sub-score definitions (all 0 to 100)
- **capabilityScore:** `100 * weightedOverlap(userCondition/procedureTags, doctor.capabilities)` where each matching capability contributes `confidence * log(1 + mentionCount)` normalized by the max in the candidate pool. If the user gave only a body area/specialty (no specific condition), use specialty-level match: 100 for primary, 60 for secondary. **Doctors with < 5 reviews: capabilityScore = null** (excluded from the capability weight; weights re-normalize).
- **trustScore:** Bayesian: `((v/(v+m))*R + (m/(v+m))*C)`, `v` = review count, `R` = doctor avg rating, `C` = mean rating of the specialty in the city, `m` = 25 (make configurable; tune to Kota data). Scale to 0..100 as `(score-1)/4*100`. Blend 80% Bayesian rating + 20% care-signal positivity ratio.
- **transparencyScore:** `profileCompleteness * 100` with a +10 bonus (cap 100) for `NMC_VERIFIED` and a +5 bonus for multi-source confirmation (>= 2 independent sources).
- **availabilityScore:** `openNow` 40, OPD slot today 20, evening/weekend coverage 15, distance (linear decay over the radius) 15, has phone or booking URL 10.

### 9.4 Overall score
```text
overall = 0.40*capability + 0.25*trust + 0.20*availability + 0.15*transparency
```
Weights shift by the user's Q5 priority:
- "Specific expertise": capability 0.55, trust 0.20, availability 0.10, transparency 0.15
- "Highest rating": trust 0.55, capability 0.20, availability 0.10, transparency 0.15
- "Open today / nearest": availability 0.55, trust 0.20, capability 0.15, transparency 0.10
- "Balanced": default weights above

If `capabilityScore` is null, drop its weight and re-normalize the others. Never present a made-up capability.

### 9.5 Diversity re-rank
Greedy: when picking the top N (default 5), apply a penalty of `-5` to each additional doctor from the same hospital/clinic already selected. Prevents top 5 being one hospital.

### 9.6 Explanation ("Why this doctor fits")
Template-based, deterministic, uses only stored facts. Examples:
`Matches your concern (sciatica): 11 patient reviews mention it. NMC-verified MS Orthopedics. Open today until 8:00 PM. 2.1 km from Talwandi.`
Rules: every claim must map to a stored field or evidence quote; show up to 2 review excerpts; never say "best", "top doctor", "guaranteed" or similar. Use "good match based on public data".

### 9.7 API contract (`/api/recommend`)
Request: `{ city, locality?, concern:{bodyArea?, chips[], freeText?}, urgency, setting, priority }`.
Response:
```json
{
  "emergency": { "triggered": false, "message": null },
  "resolvedSpecialty": { "primary": "orthopedics", "secondary": ["physiotherapy"], "confidence": 0.86 },
  "results": [
    { "doctorId": "...", "overall": 82.4,
      "subScores": { "capability": 88, "trust": 79, "transparency": 90, "availability": 70 },
      "verificationStatus": "NMC_VERIFIED",
      "why": ["..."], "evidence": [{ "tag": "sciatica", "quote": "..." }],
      "lastVerifiedAt": "2026-..." }
  ],
  "alternatives": [],
  "disclaimer": "..."
}
```
Also return `lowDataWarning: true` when fewer than 3 solid candidates exist.

### 9.8 Free-text / Hinglish understanding
- First pass: dictionary match from `shared/taxonomy.json` (`hinglish` and `aliases_hi`).
- Second pass (optional, if `GEMINI_API_KEY`): LLM maps free text to taxonomy keys ONLY (constrained list), returns confidence; if confidence < 0.6 ask the user one follow-up question instead of guessing.
- Emergency check always runs on the raw text first, before anything else.

---

## 10. Medical Safety & Legal Requirements (Mandatory)

1. **Emergency red flags** (deterministic, checked before any ranking): chest pain with sweating or arm/jaw pain, sudden weakness or facial droop or slurred speech, severe breathing difficulty, heavy bleeding, loss of consciousness, seizure, suspected poisoning, severe allergic reaction, pregnancy bleeding or severe pain, suicidal thoughts. Show a full-width banner: call **108 / 112**, go to nearest emergency hospital, then optionally list emergency-capable hospitals. For suicidal thoughts, also show a crisis helpline (verify the current number before hardcoding; keep it in config).
2. **Disclaimer on every results page:** "Information is compiled from public sources and may be incomplete or outdated. This is not medical advice or a guarantee of quality. Please verify details with the clinic."
3. **No diagnosis.** The app routes to a specialty only. Never output disease names as diagnoses.
4. **No pay-to-rank.** If sponsorship is ever added, it must be clearly labelled and separate from ranking.
5. **Privacy:** do not store user health inputs with identifiers. Store only anonymous, aggregated analytics, and make it opt-in. Do not log free-text symptoms in plain server logs.
6. **Doctor data rights:** honour opt-out, provide correction route, and show source links. Treat the DPDP Act (India) as applicable; add `docs/PRIVACY_NOTES.md` and tell the user to get legal review before public launch.
7. **Reviews:** never display reviewer names or profile photos in excerpts unless the source terms allow it. Do not edit review text. Truncate with an ellipsis only.
8. **Source terms:** README must list each data source and its terms status. Flag anything the user must review before launch.

---

## 11. Testing Requirements

**Python (`pytest`)**
- `normalize`: names (`"Dr. R.K. Sharma, MBBS MS"` -> `"r k sharma"`), phones to E.164.
- `dedupe`: same doctor from Google + hospital merges; different doctors with the same surname do not.
- `merge`: source priority respected; overwritten values logged.
- `specialty_resolver`: degree beats Google category; MBBS-only is "general_medicine".
- `review_summarizer`: grounding check drops quotes not in text; out-of-taxonomy tags discarded; mention threshold enforced.
- `hospital_roster`: use saved HTML fixtures and a mocked LLM client (no network in tests).
- `validators`, `completeness`.

**TypeScript (`vitest`)**
- `clinical-triage`: every red-flag phrase (English and Hinglish) triggers emergency; benign phrases do not.
- `ranking`: Bayesian trust (4.8 with 320 reviews beats 5.0 with 2); cold-start doctors get null capability; weights re-normalize; diversity penalty works; priority modes change order.
- `/api/recommend` contract tests with fixture DB.

**Golden tests:** a `fixtures/golden_queries.json` with 15 to 20 queries ("ghutne me dard", "chest pain and sweating", "baby fever 3 days", "acne scars") and the expected specialty + emergency flag. CI must pass all.

Run before finishing each phase: `pytest`, `npm test`, `npm run lint`, `npm run build`.

---

## 12. Phased Execution Plan

Complete each phase fully, report what changed, and wait for the user's OK when a phase needs a decision or credentials.

### Phase A: Schema & Taxonomy
- [ ] Update `schema.prisma` (Section 3), migrate.
- [ ] Create `shared/taxonomy.json` (Section 6) with the required specialties, conditions, procedures, Hinglish aliases.
- [ ] Add `collector/models.py`, `collector/config.py`, `.env.example`.
- **Done when:** migrations run clean; taxonomy loads in both Python and TS with a validation script.

### Phase B: Gold Set + Manual Import (highest value, lowest cost)
- [ ] `manual_import.py` + `gold_set_template.csv` + `docs/MANUAL_VERIFICATION.md`.
- [ ] Import sample rows; confirm they override other sources.
- **Done when:** a CSV with 10 rows imports and shows `confidence 0.95` evidence.

### Phase C: Normalize, Dedupe, Merge, Quality
- [ ] `normalize.py`, `dedupe.py`, `merge.py`, `validators.py`, `completeness.py`, `review_queue.py`.
- [ ] Rewire `pipeline.py` into stages with CLI and status command.
- **Done when:** running on `seed_kota.py` data produces deduped records and a data quality report.

### Phase D: Registry Verification
- [ ] `nmc_register.py` (Playwright, CAPTCHA => manual queue), `abdm_hpr.py` behind flag.
- **Done when:** known real test doctor names resolve to `NMC_VERIFIED` or land in `ReviewQueue` when ambiguous. Report which registry pages worked and which need manual work.

### Phase E: Hospital Roster Extraction
- [ ] `llm_extract.py`, `hospital_roster.py`, `hospitals_kota.yaml` (verified live URLs only).
- [ ] Playwright fallback in `website_scraper.py`.
- **Done when:** at least 3 Kota hospitals produce rosters with grounded snippets; tests pass with fixtures.

### Phase F: Google Places hardening + Review Intelligence
- [ ] Field masks, taxonomy x locality query grid, compliance notes.
- [ ] Rewrite `review_summarizer.py` (Section 7) + `specialty_resolver.py`.
- **Done when:** capabilities show evidence quotes; cold-start rule works.

### Phase G: Ranking + Recommend API + UI wiring
- [ ] `ranking.ts`, `recommend.ts`, `/api/recommend`, `/api/doctors/[id]`, explanations, safety banner, disclaimer, verification badges, "last checked" label, score breakdown.
- **Done when:** golden queries pass; UI shows badges, evidence quotes and low-data warnings.

### Phase H: Automation & Doctor Claim
- [ ] GitHub Actions weekly refresh, `review_cli`, `/claim` + `/remove-my-profile`, optional `/admin/review`.
- **Done when:** weekly workflow dry-run succeeds; claim flow works with the mock OTP provider.

---

## 13. Definition of Done (Whole Project)

- Every doctor in results has a visible verification badge and `lastVerifiedAt`.
- No capability badge exists without at least 2 mentions and a real review quote.
- No doctor is labelled a specialist without degree, roster, or site evidence.
- Emergency red-flag path works for English and Hinglish and is tested.
- Opt-out removes a doctor from all results and prevents re-ingestion.
- App still runs offline with seed data and no API keys.
- All tests pass and `npm run build` succeeds.
- README lists every source, its terms status, required keys, and how to run each pipeline stage.

---

## 14. Things the Agent Must Ask the User (do not guess)

1. Which API keys are available (Google Places, Gemini, SerpAPI, ABDM)?
2. Preferred LLM provider for extraction (default: Gemini Flash).
3. Whether the team can do phone verification for the top 100 Kota doctors (gold set).
4. Whether SQLite stays for now or Postgres + PostGIS is wanted immediately.
5. Admin access method for the review queue (CLI only vs web page).
6. Any hospital or clinic URLs the user wants included in `hospitals_kota.yaml`.

When blocked on any of these, finish all work that does not depend on the answer and clearly list what is pending.


keep this in mind : 
Doctor self-claim portal. The doctor gives you their own data with consent.(an additional page in this project)
Direct partnership. Ask Kota hospitals and clinics for roster data. Many will say yes for free visibility.
Doctor associations. Kota IMA branch member lists.
Government sources. Rajasthan health department hospital lists, NHM district pages, medical college faculty pages (e.g. Kota government medical college).