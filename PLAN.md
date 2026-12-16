# FindUrDr — Project Architecture & Implementation Plan

> **Status:** Draft for Review  
> **First Test City:** Kota, Rajasthan, India (architected to scale to any city)

---

## 1. Project Goal

Build **FindUrDr**, a polished, highly interactive web application that:
1. Asks the user for their **city/locality** and **4–5 targeted health & preference questions**.
2. Identifies the right medical specialty (and flags medical emergencies safely).
3. Collects and enriches **complete public doctor profiles** across Google Maps, hospital rosters, and personal/clinic websites.
4. Analyzes **public patient reviews** to summarize *what conditions and treatments each doctor is actually capable of handling*, backed by real review excerpts.
5. Displays a clean, interactive shortlist and full doctor dossiers (contacts, OPD timings/availability, affiliated hospitals, specialties, qualifications, public photos, reviews, and website links).

---

## 2. Chosen Tech Stack

- **Frontend & Web API:** **Next.js 15 (App Router) + TypeScript**
  - Fast, interactive multi-step question flow, SEO-friendly doctor profile pages, and built-in API routes.
- **UI, Styling & Maps:** **Tailwind CSS + Framer Motion + Lucide Icons + Leaflet (OpenStreetMap)**
  - Smooth step-by-step transitions, visual symptom/body-area cards, responsive clinic photo galleries, and a free interactive city map.
- **Database & Caching:** **SQLite + Prisma ORM** (PostgreSQL-ready)
  - Zero-config local relational database to cache city/doctor records, reviews, capabilities, images, and hospital links; scales to PostgreSQL by changing one connection string.
- **Data Collection & Review NLP Worker:** **Python 3.14** (`httpx`, `beautifulsoup4`, `trafilatura`, `rapidfuzz`, `pytest`)
  - Dedicated ingestion pipeline for calling APIs, parsing hospital/doctor websites (`schema.org/Physician` & OpenGraph), deduplicating records, and mining review capabilities.
- **Clinical Matching Layer:** **Clinical Rule-First Hybrid** (Deterministic Clinical Triage Matrix + English/Hinglish Symptom Dictionary + Optional Gemini Flash NLU)
  - Reliable, auditable, works offline with zero API keys, and optionally uses an LLM to parse free-text symptoms and summarize long review sets.

---

## 3. Data Collection Strategy (Beyond Google Maps Alone)

Google Maps listings in India often miss degrees (`MBBS`, `MD`, `MS`, `DM`), detailed sub-specialties, and hospital affiliations. To build **complete doctor profiles**, FindUrDr uses a **4-layer public data pipeline**:

### Layer 1: Discovery via Google Places API (New) & OpenStreetMap
- **Google Places API (New)** (`Text Search` + `Place Details` + `Place Photos`):
  - Queries e.g. `"Orthopedic doctor in Kota Rajasthan"` or `"Dermatologist near Talwandi Kota"`.
  - Extracts: `displayName`, `formattedAddress`, `location` (lat/lng), `nationalPhoneNumber`, `websiteUri`, `rating`, `userRatingCount`, `reviews`, `regularOpeningHours`, `openNow`, `photos`, and `googleMapsUri`.
  - *Note on compliance:* Uses official API endpoints rather than fragile raw HTML scraping of Google Maps (which breaks frequently and hits anti-bot/CAPTCHA gates). Supports an optional **SerpAPI / Outscraper** adapter if deeper review pagination (>5 reviews per place) is needed.
- **OpenStreetMap Overpass API (Zero-Key Fallback):**
  - Queries `amenity=doctors`, `amenity=clinic`, and `amenity=hospital` within the city bounding box so local discovery works even without a Google API key.

### Layer 2: Multi-Source Public Web Enrichment (Python Crawler)
For every discovered doctor/clinic with a `websiteUri`, plus public hospital directories in the target city:
- **Hospital Roster Parsing (Kota Launch Focus):**
  - Extracts doctor lists, departments, qualifications (`MBBS`, `MD`, `MS`, `DM`, `MCh`, `DNB`, `BDS`, `MDS`), and OPD timings from public hospital websites (e.g., Sudha Hospital, Maitri Hospital, Kota Heart Institute, Bharat Vikas Parishad, Jaiswal Hospital, Mittal Hospital, NMCH/MBS public listings).
- **Personal & Clinic Website Scraper:**
  - Respects `robots.txt` and rate limits.
  - Extracts structured **`schema.org/Physician` / `MedicalClinic`** JSON-LD metadata, **OpenGraph** tags (`og:image`, `og:description`), doctor bios, appointment booking URLs, and validated public images (`HTTP 200`, minimum dimensions to exclude icons).

### Layer 3: Review-Driven Capability & Treatment Extractor
Raw star ratings don't tell a patient *what* a doctor treats best. `collector/enrich/review_summarizer.py` processes all collected public reviews for each doctor to produce:
1. **Treated Conditions & Procedures:** Maps patient mentions to structured medical tags (e.g., `Knee Replacement (18 mentions)`, `Back Pain & Sciatica (11 mentions)`, `Cataract Surgery`, `PCOS`, `Child Vaccination`, `Root Canal`).
2. **Inferred Sub-Specialties:** When Google only says `"Doctor"` or `"Clinic"`, frequent review keywords infer concrete sub-specialties with confidence scores.
3. **Patient Care Experience Signals:** Extracts recurring feedback themes such as *listens patiently*, *clear explanation*, *honest/minimal tests*, *clean clinic*, or *long wait times*.
4. **Evidence-Linked Capability Summary:** Generates a concise *"What patients visit this doctor for"* summary where every capability badge links back to real supporting review excerpts (zero hallucination).

### Layer 4: Entity Resolution, Cross-Source Verification & Caching
- Merges overlapping clinic + hospital + web records using `googlePlaceId`, normalized phone numbers, and fuzzy name + geo-proximity (`rapidfuzz` >= 88% within 100m).
- **Source Provenance & Trust Badges:** Every doctor record tracks which independent sources confirmed their details (`Google Places`, `OpenStreetMap`, `Hospital Roster`, `Personal Website`) and displays clickable source links so patients can verify genuineness.
- Caches `(city, specialty)` pulls in `CitySearchCache` (7-day freshness TTL) for fast repeat searches without exhausting API quotas.

---

## 4. Clinical Symptom-to-Specialty Matching (Why Hybrid?)

| Option | Reliability | Cost & Speed | Verdict |
| :--- | :--- | :--- | :--- |
| Pure Rule-Based | High & deterministic | $0, <5ms | Great for structured choices; weak on messy free text. |
| Pure LLM Chat | Unpredictable for emergencies | Paid + 1–3s latency | Risky as the sole clinical router. |
| **Clinical Rule-First Hybrid (Selected)** | **Highest** — deterministic emergency red-flag & specialty tree | **$0 baseline** (dictionary fallback) + optional Gemini Flash for free-text/Hinglish | **Best balance of clinical safety, speed, and flexibility.** |

### How Matching & Ranking Works
1. **Emergency Red-Flag Check (Deterministic):** Symptoms like chest pain + sweating, sudden facial droop/weakness, severe bleeding, or breathing distress trigger an immediate safety banner (`108` / `112` + emergency hospital guidance) before routine results.
2. **Specialty Mapping:** Maps user answers + English/Hinglish free text (*"ghutne me dard"*, *"pet dard"*, *"chakkar"*) to primary and secondary specialties.
### Multi-Category Public-Data Ranking System

Instead of a single opaque list, FindUrDr ranks doctors across **5 transparent public-data categories** (and lets users switch category tabs or browse city-wide **Specialty Leaderboards** like *Top Cardiologists in Kota*):

1. **Overall Best Match (`0–100` Composite Score):**
   - Weighted blend of **Condition/Capability Match (40%)**, **Patient Trust (25%)**, **Availability & Locality Fit (20%)**, and **Profile Transparency (15%)**.
2. **Treatment & Condition Expertise (`capabilityScore`):**
   - Ranks doctors by how frequently and positively **public patient reviews** mention treating the user's specific condition or procedure (e.g., *Knee Replacement*, *Sciatica*, *Acne Scars*, *PCOS*).
3. **Patient Trust & Reputation (`trustScore` — Bayesian Smoothed):**
   - Uses Bayesian smoothing `((v / (v + m)) * R + (m / (v + m)) * C)` (with `m = 25` reviews) plus positive review sentiment (bedside manner, honest advice, explanation clarity)—so a `4.8★ (320 reviews)` doctor fairly outranks a `5.0★ (2 reviews)` listing.
4. **Public Transparency & Verification (`transparencyScore`):**
   - Ranks doctors by verifiable public completeness: confirmed medical degrees (`MBBS`/`MD`/`MS`/`DM`), personal or hospital website, clear OPD schedule, public clinic/doctor photos, and cross-source confirmation (`Google Places` + `OpenStreetMap` + `Hospital Roster`).
5. **Availability & Accessibility (`availabilityScore`):**
   - Ranks doctors by `openNow`, evening/weekend OPD coverage, proximity to the selected Kota locality, and direct phone/booking options.

- **Specialty Leaderboards (`/rankings`):** Dedicated city-level rankings per medical specialty (e.g., *Cardiology, Orthopedics, Dermatology, Pediatrics, Gynecology, ENT, Dentistry, General Medicine*) filterable by any of the 5 ranking categories above.
- **Visible Score Breakdown:** Every doctor card shows its 4 sub-scores (`Expertise`, `Trust`, `Transparency`, `Availability`) so users see *why* a doctor ranked `#1`.

---

## 5. Interactive 5-Question User Experience

1. **Q1 — City & Locality:** Choose city (pre-configured with **Kota, Rajasthan** localities: *Talwandi, Vigyan Nagar, Dadabari, Mahaveer Nagar, Gumanpura, Kunhari, Aerodrome Circle, Anywhere in Kota* + extensible city search).
2. **Q2 — Health Concern / Body Area:** Interactive visual body-system cards + clickable symptom chips + optional free-text box.
3. **Q3 — Urgency & Duration:** *Need care today / Acute*, *Few days to 2 weeks*, *Ongoing / Chronic*, or *Routine checkup / Second opinion*.
4. **Q4 — Care Setting & Preferences:** *Private Clinic*, *Multi-Specialty Hospital OPD*, *Telehealth / Video*, or *No preference* + optional rating/website filters.
5. **Q5 — Top Priority:** *Specific condition expertise (review-matched)*, *Highest Google rating*, *Open today / Nearest*, or *Balanced best match*.

### Results & Doctor Dossier View
- **Shortlist Cards:** Portrait/clinic photo, Name & Degrees (`MBBS, MS`), Specialty, Match % + *"Why this doctor fits"* explanation, top **Review-Extracted Capabilities**, OPD hours / Open Now badge, Affiliated Hospital, and quick **Call / Website / Maps Directions** buttons.
- **Full Public Dossier (`/doctors/[id]` or Drawer):** Public photo gallery, full Google reviews with highlighted treatment tags, extracted care strengths, weekly OPD schedule, hospital details, and external website links.
- **Interactive Map Toggle:** Leaflet map view plotting clinics & hospitals across Kota.

---

## 6. Planned Folder Structure

```text
findurdr/
├── build.spec
├── PLAN.md
├── prisma/
│   └── schema.prisma            # Doctor, Hospital, DoctorCapability, Review, DoctorImage, CitySearchCache
├── collector/                   # Python 3.14 Data Collection & Review NLP Pipeline
│   ├── requirements.txt
│   ├── pipeline.py              # CLI & orchestrator for city/specialty ingestion & dedup
│   ├── seed_kota.py             # Starter Kota, Rajasthan dataset for immediate offline testing
│   ├── sources/
│   │   ├── google_places.py     # Places API (New) + optional SerpAPI adapter
│   │   ├── osm_overpass.py      # OpenStreetMap medical clinic/hospital fallback
│   │   └── kota_hospitals.py    # Public hospital roster & OPD extractor
│   ├── enrich/
│   │   ├── website_scraper.py   # schema.org/Physician, OpenGraph, bios, public images
│   │   └── review_summarizer.py # Extracts treated conditions, procedures & care strengths
│   └── tests/
└── src/                         # Next.js 15 App Router + TypeScript
    ├── lib/
    │   ├── clinical-triage.ts   # Red-flag rules + English/Hinglish specialty router
    │   └── ranking.ts           # Capability-aware Bayesian scoring & match explanations
    ├── app/
    │   ├── page.tsx             # Landing + interactive 5-step wizard + results
    │   ├── rankings/page.tsx    # City-wide specialty & multi-category leaderboards
    │   ├── doctors/[id]/page.tsx
    │   └── api/
    │       ├── recommend/route.ts
    │       ├── rankings/route.ts
    │       └── doctors/[id]/route.ts
    └── components/
        ├── QuestionWizard.tsx
        ├── DoctorCard.tsx
        ├── DoctorProfileModal.tsx
        └── CityMap.tsx
```

---

## 7. Phased Implementation Roadmap

1. **Phase 1 — Foundation & Database:** Initialize Next.js + TypeScript + Tailwind + Prisma SQLite schema (`Doctor`, `Hospital`, `DoctorCapability`, `Review`, `DoctorImage`, `CitySearchCache`).
2. **Phase 2 — Python Data Collector & Review Summarizer:** Build `google_places.py`, `osm_overpass.py`, `website_scraper.py`, `review_summarizer.py`, and the Kota starter/live pipeline with `pytest` tests.
3. **Phase 3 — Clinical Triage & Ranking Engine:** Implement `clinical-triage.ts`, `ranking.ts`, and `/api/recommend` + `/api/doctors/[id]` with `vitest` unit tests.
4. **Phase 4 — Interactive Frontend UI:** Build the 5-step visual wizard, Kota locality selector, results list, capability badges, full public doctor profile view, and Leaflet city map.
5. **Phase 5 — Verification:** Run automated test suites (`pytest`, `npm test`, `npm run build`) and manually verify end-to-end Kota clinical flows in the browser.
