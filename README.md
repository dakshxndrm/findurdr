<div align="center">

# 🩺 FindUrDr.

### Verified doctor discovery, guided by clinical triage, built on evidence instead of hype.

Answer 5 quick questions (English or Hinglish) → get a safe specialty match → see a ranked, explainable shortlist of **verified** doctors in your city, with real addresses, OPD timings, honest fees, and Google Maps pins.

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Tailwind](https://img.shields.io/badge/Tailwind-v4-06B6D4?logo=tailwindcss&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?logo=supabase&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini-2.5%20Flash%20(optional)-8E75B2?logo=googlegemini&logoColor=white)
![Vercel](https://img.shields.io/badge/Deployed%20on-Vercel-black?logo=vercel)

**Launch city: Kota, Rajasthan, India** · architected to scale to any city

</div>

---

## 📑 Table of Contents

1. [The Problem](#-the-problem)
2. [What FindUrDr Does](#-what-findurdr-does)
3. [How It Works: The Patient Journey](#-how-it-works-the-patient-journey)
4. [System Architecture](#-system-architecture)
5. [Our Approach & Design Principles](#-our-approach--design-principles)
6. [Clinical Triage Engine](#-clinical-triage-engine)
7. [Ranking Engine](#-ranking-engine)
8. [LLM Verification Layer](#-llm-verification-layer-grounded-reranker)
9. [Data Collection Pipeline](#-data-collection-pipeline)
10. [Data Model](#-data-model)
11. [Google Data Policy](#-google-data-policy)
12. [Privacy, Safety & Trust](#-privacy-safety--trust)
13. [Doctor & Patient Portals](#-doctor--patient-portals)
14. [API Reference](#-api-reference)
15. [Project Structure](#-project-structure)
16. [Getting Started](#-getting-started)
17. [Configuration](#-configuration-environment-variables)
18. [Testing & CI/CD](#-testing--cicd)
19. [Deployment](#-deployment)
20. [Current Data Snapshot & Known Limitations](#-current-data-snapshot--known-limitations)
21. [Roadmap](#-roadmap)
22. [Documentation Index](#-documentation-index)
23. [Disclaimer](#-disclaimer)

---

## 🎯 The Problem

Finding the right doctor in an Indian city is harder than it should be:

- **Commercial directories** are pay-to-rank, and star ratings can be gamed.
- **Google Maps listings** often say only "Doctor" or "Clinic". They rarely show degrees, real specialty, OPD timings, or fees.
- **Patients don't know which specialist to see.** "Ghutne me dard" (knee pain) could mean an orthopedist, a physiotherapist, or a general physician.
- **Emergencies get lost in routine search.** Chest pain with sweating should never end up in a "find a clinic" list.

FindUrDr tackles all four: it **triages first**, **verifies identity from a trusted registry**, **shows where every fact came from**, and **never invents anything**.

---

## ✨ What FindUrDr Does

| | Feature | Details |
|---|---|---|
| 🧭 | **5-step guided triage** | City/locality → health concern (12 body-area cards + symptom chips + free text) → urgency → care setting → priority |
| 🚨 | **Deterministic emergency screening** | 10 red-flag patterns (English + Hinglish) run *before* anything else and show `108` / `112` / `14416` (Tele-MANAS) |
| 🗣️ | **English + Hinglish understanding** | A shared taxonomy of 20 specialties, 78 conditions and 52 procedures with Hindi/Hinglish aliases |
| ✅ | **Verified doctor profiles** | Identity spine from the IMA Rajasthan roster, enriched from hospital rosters, clinic websites, OpenStreetMap and doctor self-claims |
| 📊 | **Explainable 5-category ranking** | Overall Match · Treatment Expertise · Patient Trust · Most Verified · Available Today, each with a visible score breakdown |
| 🔍 | **Source provenance** | Every stored fact keeps `source`, `sourceUrl`, `confidence` and `capturedAt` in a `FieldEvidence` audit table |
| 🗺️ | **Real addresses & Maps** | Cleaned sitting address, `Open in Google Maps ↗` button, interactive Leaflet city map |
| 💸 | **Honest fees** | Exact fee when verified; otherwise `N/A` plus a clearly labelled specialty range (e.g. `Typ. ₹400–₹800 in Kota`) |
| ⚖️ | **Side-by-side comparison** | Compare drawer for shortlisted doctors |
| 🏆 | **City leaderboards** | `/rankings` filtered by specialty, locality and ranking category |
| 🔎 | **Direct name search** | `/search` queries the database first, with an optional rate-limited web fallback |
| 📅 | **OPD visit booking** | Firebase-authenticated patients can book a visit |
| 🗄️ | **Patient-controlled Health Vault** | Patient gets `read_write`; the booked doctor gets strict `read_only` (Google Drive ACL, with a PostgreSQL fallback) |
| 🩹 | **Doctor self-claim & opt-out** | OTP-verified `/claim` and `/remove-my-profile`; opt-outs are hashed so the collector never re-ingests them |
| 🛡️ | **Human-in-the-loop moderation** | `/admin/review` for the review queue and patient-comment moderation |

---

## 🧑‍⚕️ How It Works: The Patient Journey

```mermaid
flowchart LR
    A["1. Location<br/>city + locality"] --> B["2. Concern<br/>body area, symptoms,<br/>free text"]
    B --> C["3. Urgency<br/>today / days / chronic / routine"]
    C --> D["4. Care setting<br/>clinic / hospital / telehealth"]
    D --> E["5. Priority<br/>match / expertise / trust /<br/>availability / transparency"]
    E --> F{"Emergency<br/>red flag?"}
    F -- "yes" --> G["🚨 Emergency banner<br/>108 · 112 · 14416"]
    F -- "no" --> H["Specialty routing"]
    G --> H
    H --> I["Candidate retrieval<br/>from PostgreSQL"]
    I --> J["Deterministic<br/>5-score ranking"]
    J --> K["Grounded LLM<br/>verification (optional)"]
    K --> L["Shortlist cards,<br/>map, compare, dossier"]
```

**The five questions**

1. **Location**: city and locality (Kota localities such as Talwandi, Vigyan Nagar, Dadabari, Mahaveer Nagar, Gumanpura, Kunhari, Aerodrome Circle).
2. **Concern**: pick a body area (bones, heart, skin, stomach, women's health, child care, brain/nerves, eyes, ENT, dental, mental wellbeing, general) and symptom chips, and optionally describe it in your own words.
3. **Urgency**: *need care today*, *a few days to 2 weeks*, *ongoing/chronic*, or *routine checkup / second opinion*.
4. **Care setting**: any, private clinic, multi-specialty hospital, or telehealth.
5. **Priority**: balanced best match, condition expertise, patient trust, available today, or most verified profiles.

---

## 🏗️ System Architecture

FindUrDr has three cooperating layers: a **Python collector** that builds the dataset offline, a **Supabase PostgreSQL** database as the single source of truth, and a **Next.js app** that triages, ranks and serves.

```mermaid
flowchart TB
    subgraph COLLECT["① COLLECT · Python pipeline (collector/)"]
        direction TB
        IMA["IMA Rajasthan roster<br/>identity spine"]
        ROSTER["Hospital rosters +<br/>govt / medical-college lists"]
        OSM["OpenStreetMap +<br/>Nominatim geocoding"]
        SEARX["Self-hosted SearXNG<br/>$0 metasearch"]
        GOLD["Team gold set CSV<br/>phone-verified, conf 0.95"]
        GPID["Google place_id matcher<br/>ID only"]
        IMA --> NORM
        ROSTER --> NORM
        OSM --> NORM
        SEARX --> SITE["Website scraper<br/>JSON-LD, OG, OPD, fees"] --> NORM
        GOLD --> NORM
        GPID --> NORM
        NORM["Normalize → Dedupe → Merge<br/>source-priority + FieldEvidence"] --> QUAL["Specialty resolver,<br/>completeness, scoring,<br/>ReviewQueue"]
    end

    subgraph STORE["② STORE"]
        direction TB
        SQLITE[("SQLite staging<br/>prisma/dev.db")]
        SUPA[("Supabase PostgreSQL<br/>source of truth")]
        QUAL --> SQLITE -- "db_sync.py<br/>non-destructive upsert" --> SUPA
    end

    subgraph SERVE["③ SERVE · Next.js 15 (src/)"]
        direction TB
        UI["Wizard · Directory · Rankings ·<br/>Dossier · Map · Compare"]
        TRIAGE["clinical-triage.ts<br/>red flags + taxonomy + Gemini NLU"]
        RANK["ranking.ts<br/>5 scores + gate + diversity"]
        VERIFY["llm-doctor-verifier.ts<br/>ID-whitelisted re-rank"]
        LIVE["google-live.ts<br/>on-demand, never persisted"]
        UI --> TRIAGE --> RANK --> VERIFY --> UI
        UI --> LIVE
    end

    SUPA <--> TRIAGE
    SUPA <--> RANK
    CLAIM["/claim · /remove-my-profile<br/>OTP verified"] --> SUPA
    AUTH["Firebase Auth →<br/>appointments + health vault"] --> SUPA
```

### Request lifecycle: `POST /api/recommend`

```mermaid
sequenceDiagram
    actor P as Patient
    participant UI as Wizard UI
    participant API as /api/recommend
    participant T as clinical-triage.ts
    participant DB as Supabase PostgreSQL
    participant R as ranking.ts
    participant L as llm-doctor-verifier.ts
    participant G as Gemini (optional)

    P->>UI: Answers 5 questions
    UI->>API: TriageInput JSON
    API->>T: runClinicalTriage(input)
    T->>T: Red-flag regexes → taxonomy match
    opt free text ≥ 6 chars and GEMINI_API_KEY set
        T->>G: "pick specialty keys from this allow-list"
        G-->>T: JSON (validated against taxonomy)
    end
    T-->>API: primary + secondary specialties, keywords, emergencyAlert
    API->>DB: queryCandidateDoctorsForRecommend (≤ 50, opted-out excluded)
    DB-->>API: hydrated doctors (never DoctorPrivateContact)
    API->>R: rankDoctorsByCategory
    R-->>API: ranked doctors with score breakdown + whyPicked
    API->>L: verifyAndRankDoctorsWithLlm (top 25 → up to 20)
    L->>G: candidate JSON + strict rules
    G-->>L: selected IDs, fit tiers, reasons
    L-->>API: only IDs that exist in the pool
    API-->>UI: triage + doctors + llmMeta + disclaimer
```

### Tech stack

| Layer | Technology |
|---|---|
| **Web app** | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, Framer Motion, Lucide icons, Leaflet |
| **Database** | Supabase PostgreSQL via `pg` (server-side), schema in [`supabase/schema.sql`](supabase/schema.sql), verified TLS with `supabase/prod-ca-2021.crt` |
| **Auth** | Firebase Authentication for patients (ID token verified server-side); phone-OTP + signed session token for doctors |
| **Collector** | Python with `httpx`, `beautifulsoup4`, `trafilatura`, `pydantic`, `rapidfuzz`, `phonenumbers`, `langdetect`, `pyyaml`, `psycopg` |
| **Search enrichment** | Self-hosted **SearXNG** metasearch (Docker Compose), so there is no per-query API cost |
| **AI (optional)** | Gemini `2.5-flash` (fallback `gemini-3-flash-preview`) for symptom NLU and grounded re-ranking; everything works without a key |
| **Storage** | Google Drive (service account, `drive.file` scope) for health documents, with a PostgreSQL `staged_db` fallback |
| **Hosting & CI** | Vercel (Production + Preview), GitHub Actions (CI + weekly data refresh) |

---

## 🧠 Our Approach & Design Principles

1. **Clinical safety first.** Emergency screening is plain regex, not an LLM. It always runs on the raw text first, and it never depends on a network call.
2. **Rule-first hybrid, not LLM-first.** A deterministic taxonomy does the routing. An LLM may *refine* the result, but only within an allow-list of specialty keys.
3. **Never fabricate.** Unknown fields are stored as `null`. LLM output is schema-validated, and any doctor ID it returns that isn't in the retrieved pool is dropped. Review-derived capabilities must be backed by a real quote.
4. **Provenance over polish.** Every fact carries its source and confidence. When sources disagree, a fixed trust order decides, and the losing values are kept for audit.
5. **Identity from a registry, not from popularity.** Doctors come from an official roster (IMA Rajasthan), not from scraping consumer aggregators.
6. **Compliance by design.** Aggregators such as Practo, Justdial, Lybrate, 1mg and Apollo247 are never scraped. `robots.txt` is honoured. Per-host delay is at least 2 s. Google content is never persisted (only `googlePlaceId`).
7. **Explainable results.** Each card shows four sub-scores and a short, fact-grounded "why this doctor" list. Hype words like "best" or "guaranteed" are filtered out of generated copy.
8. **Graceful degradation.** No Gemini key? Deterministic ranking. No Google key? OpenStreetMap and address-based Maps links. No Drive credentials? Staged DB storage. No SMS webhook? Dev OTP hint in local dev.
9. **Privacy by isolation.** Doctors' personal mobiles live in a separate table that public queries never touch. Symptom text is never logged.

### Why a rule-first hybrid?

| Approach | Reliability | Cost / speed | Verdict |
|---|---|---|---|
| Pure rule-based | High, deterministic | $0, <5 ms | Great for structured inputs; weak on messy free text |
| Pure LLM chat | Unpredictable for emergencies | Paid, 1–3 s latency | Too risky as the only clinical router |
| **Rule-first hybrid (chosen)** | **Highest**: deterministic emergency and specialty tree | **$0 baseline**, optional Gemini for free-text / Hinglish | **Best balance of safety, speed and flexibility** |

---

## 🚨 Clinical Triage Engine

**File:** [`src/lib/clinical-triage.ts`](src/lib/clinical-triage.ts) · **Data:** [`shared/taxonomy.json`](shared/taxonomy.json)

`runClinicalTriage(input)` runs these steps in order:

1. **Emergency red-flag check** on the combined free text and symptom chips. Ten patterns, in English and Hinglish:

   | Pattern group | Example trigger words |
   |---|---|
   | Cardiac warning signs | crushing chest pain, chest pain with sweating / arm / jaw, *seene me dard* |
   | Stroke signs | facial droop, slurred speech, one-sided weakness, *ek taraf kamzori* |
   | Severe breathing difficulty | unable to breathe, choking, *saans nahi aa…* |
   | Heavy bleeding | heavy / uncontrolled bleeding, *zyada khoon* |
   | Loss of consciousness | unconscious, *behosh* |
   | Active seizure | seizure, *mirgi ka daura* |
   | Poisoning / overdose | poison, *zeher*, overdose |
   | Severe allergic reaction | anaphylaxis, throat swelling |
   | Obstetric emergency | bleeding or severe pain during pregnancy |
   | **Crisis support** | suicidal thoughts, self-harm, *jeene ka mann nahi* → shows **Tele-MANAS 14416** instead of the ambulance line |

   A match returns an `EmergencyAlert` (helplines and emergency hospitals) that is shown **before** routine results.

2. **Taxonomy matching.** Free text and chips are matched against condition labels, procedure labels, specialty aliases (English, Hindi, Hinglish) and their keys. Each hit votes for the specialties it maps to.
3. **Body-area default.** The selected body-area card sets the default primary specialty (e.g. *Bones, Joints & Back* → Orthopedics). If free text produces a stronger specialty vote, that one wins and the area default becomes secondary.
4. **Optional Gemini NLU** (only if `GEMINI_API_KEY` is set and the note is ≥ 6 chars). The model must return JSON with `specialtyKey` / `secondaryKeys` **drawn strictly from the taxonomy's 20 keys**, 1–4 keywords, a one-sentence summary that doesn't diagnose, and a confidence. Anything outside the allow-list is discarded. Temperature is `0`, the timeout is 4.5 s, results are cached for 2 minutes, and a fallback model is tried on failure.
   - confidence < 0.6 → `needsFollowUp = true`
   - confidence ≥ 0.8 (or no dictionary hit) → AI specialty may take over as primary
5. **Result.** Primary specialty, secondary specialties, extracted keywords, confidence, reasoning text and the emergency alert.

**Specialties covered (20):** General Medicine, Cardiology, Orthopedics, Dermatology, Pediatrics, Gynecology & Obstetrics, ENT, Dentistry, Ophthalmology, Neurology, Gastroenterology, Urology, Psychiatry, Pulmonology, Endocrinology, Nephrology, General Surgery, Oncology, Physiotherapy, AYUSH.

A fixture of **18 golden queries** ([`fixtures/golden_queries.json`](fixtures/golden_queries.json)) guards routing regressions in the Vitest suite.

---

## 📊 Ranking Engine

**File:** [`src/lib/ranking.ts`](src/lib/ranking.ts)

Instead of one opaque list, each doctor gets **four sub-scores (0–100)** and a weighted **overall** score.

### The four sub-scores

| Score | How it is computed |
|---|---|
| **Expertise** (`capabilityScore`) | Needs ≥ 3 patient feedback entries, otherwise `null` (cold start). With matching condition tags: `(55 if primary specialty, else 35) + 45 × min(1, Σ conf·ln(1+mentions) / 2.2)`. Without tag matches: specialty-level fallback of `85` (primary) / `60` (secondary) / `30`, plus a depth bonus of up to 12 |
| **Trust** (Bayesian) | `80%` Bayesian-smoothed rating scaled to 0–100, `+ 20%` care-signal positivity (listens patiently, clear explanation, honest/minimal tests, clean clinic, good follow-up vs. long wait, rude, expensive) |
| **Transparency** | `profileCompleteness × 100`, `+10` if `NMC_VERIFIED`, `+5` if confirmed by ≥ 2 independent sources (capped at 100) |
| **Availability** | `+40` open now · `+20` OPD hours known · `+15` evening/weekend hours · `+10–15` locality fit · `+10` phone or booking link |

**Bayesian smoothing** keeps a `5.0★ (2 reviews)` doctor from outranking `4.8★ (320 reviews)`:

```
bayes = (v / (v + m)) · R  +  (m / (v + m)) · C
        v = number of ratings   R = doctor's rating
        m = 25 (prior weight)   C = city mean rating (default 4.3)
```

### Priority weights

The patient's Q5 choice (or the ranking tab) reweights the four scores:

| Priority | Expertise | Trust | Availability | Transparency |
|---|---:|---:|---:|---:|
| **Overall** (balanced) | 40% | 25% | 20% | 15% |
| Expertise | 55% | 20% | 10% | 15% |
| Trust | 20% | 55% | 10% | 15% |
| Availability | 15% | 20% | 55% | 10% |
| Transparency | 20% | 20% | 10% | 50% |

### Fairness and safety rules built into the ranker

- **Cold-start rule.** When `expertise` is `null`, the expertise weight is dropped and the remaining weights are re-normalised. A doctor with no feedback is neither rewarded nor punished for it.
- **Verification gate.** If at least 3 verified doctors are in the pool (`IMA_VERIFIED`, `NMC_VERIFIED`, `SELF_CLAIMED`, `HOSPITAL_LISTED`), they always rank ahead of unverified ones.
- **Diversity re-rank.** A greedy pass subtracts **5 points** for each additional doctor from the same clinic/hospital, so one institution can't fill the whole list.
- **Filters.** Minimum rating, "has website", and care setting (clinic / hospital / telehealth) are applied before scoring.
- **Staleness flag.** A profile not re-verified in 90+ days is marked stale.
- **Fact-grounded explanations.** `whyPicked` lines are built from stored facts only, such as "IMA Rajasthan verified (Kota Branch)", "Matches concern (Knee Pain): 4 reviews mention it", or "Listed at …". Up to 2 real evidence quotes are attached.
- **Capability badges need evidence.** A badge appears only when ≥ 3 approved patient feedback entries exist for that doctor.

---

## 🤖 LLM Verification Layer (Grounded Reranker)

**File:** [`src/lib/llm-doctor-verifier.ts`](src/lib/llm-doctor-verifier.ts)

After deterministic ranking, the top 25 candidates (up to 20 returned) can go through an optional Gemini "directory auditor":

- The prompt carries a **compact JSON of candidate fields only** (specialty, qualifications, clinic, address, fee, verification status, capabilities, bio snippet, scores).
- **Strict rules:** select only IDs from the list; never diagnose; never use "best/top/guaranteed"; put off-fit doctors in `excludedIds`; give each selected doctor a `fitTier` (`strong_match` · `good_match` · `confirm_details`) and a one-sentence reason **using only facts in the record**.
- **Zero-fabrication re-hydration.** The model only chooses and orders. The final cards are rebuilt from the *original* database objects. Hallucinated IDs are rejected, tiers are validated, and superlatives are replaced with "well-matched".
- **Deterministic fallback.** If the feature is disabled (`ENABLE_LLM_RANKER=false`), there is no key, the call times out (5.5 s), or the JSON is invalid, the deterministic list is returned unchanged, with `llmMeta.mode = "deterministic_fallback"`.
- Responses are cached in memory for 2 minutes, keyed by a SHA-256 of the query and candidate IDs.

---

## 🔬 Data Collection Pipeline

**Folder:** [`collector/`](collector/) · **Entry point:** `python -m collector.pipeline`

> Google Maps scraping is deliberately **not** the data foundation. Maps listings in India lack degrees, specialty and timings, and scraping them breaks terms of service. Identity comes from a registry; everything else enriches it.

### Source trust order

When two sources disagree on a field, the **lower number wins** ([`collector/resolve/merge.py`](collector/resolve/merge.py)). The losing value is written to `FieldEvidence`, so nothing is silently overwritten.

| Rank | Source | Trusted for |
|:---:|---|---|
| 1 | **Doctor self-claim** (`/claim`, OTP verified) | Timings, contact, bio, services |
| 2 | NMC / State Medical Register *(adapter built, disabled by default)* | Registration number, qualification |
| 3 | ABDM HPR *(reserved)* | Official IDs |
| 4 | **Hospital rosters & clinic websites** | Roster, department, OPD timings, affiliation |
| 5 | **Team gold set** (phone/WhatsApp verified, `confidence = 0.95`) | Anything the team verified |
| 6 | Google Places | `place_id`, matched live at request time |
| 7 | OpenStreetMap | Fallback location |
| 8 | Review-inferred | Sub-specialty hints (always labelled *inferred*) |

The identity spine is **IMA Rajasthan** (polite DataTables scrape of the public member directory, or CSV import). Clinics and hospitals are rejected. Standalone facility records are not stored as doctors.

### Pipeline stages

```mermaid
flowchart LR
    S1["spine<br/>IMA live / CSV / gold set"] --> S2["registry<br/>NMC (off by default)"]
    S2 --> S3["roster_enrich<br/>hospital rosters"]
    S3 --> S4["govt_enrich<br/>medical-college lists"]
    S4 --> S5["osm_enrich<br/>OpenStreetMap"]
    S5 --> S6["searxng<br/>batched web enrichment"]
    S6 --> S7["specialty<br/>confidence resolver"]
    S7 --> S8["match<br/>Google place_id only"]
    S8 --> S9["quality<br/>validate + ReviewQueue"]
    S9 --> S10["score<br/>completeness + DoctorScore"]
    S10 --> S11["report<br/>data-quality markdown"]
```

Additional stages used for the Kota build-out: `clinic_enrich` (two-step smart clinic matching) and `geo_enrich` (Nominatim and Kota locality centroids).

**Reliability features** ([`collector/orchestration.py`](collector/orchestration.py)):

- **Idempotent & resumable.** Per-stage checkpoints are kept in `.pipeline_state.json`; use `--resume`.
- **`PipelineRun` tracking.** Every stage records in / out / skipped / flagged counts.
- **Dead-letter queue.** A record that fails 3 times goes to `ReviewQueue` with reason `pipeline_error`.
- **Dry-run mode.** `pipeline dry-run` prints the plan and **estimated Google API cost** with zero network calls.
- **Structured JSONL logs** in `logs/`, plus alert webhooks for failures or ≥ 80% quota use.

### Polite crawling

[`collector/http_client.py`](collector/http_client.py) enforces:

- `robots.txt` checks per host (cached)
- A **minimum 2.0 s per-host delay** (token bucket)
- A clear user-agent: `FindUrDrBot/0.1 (contact: <your email>)`
- Timeouts, 3 attempts with exponential backoff and jitter, and `Retry-After` handling on 429
- CAPTCHA or login walls cause the adapter to **stop and queue**; it never tries to bypass them
- SSRF-hardened URL checks for scraped links

### Entity resolution (dedupe & merge)

[`collector/resolve/dedupe.py`](collector/resolve/dedupe.py) scores whether two records are the same person:

| Signal | Score |
|---|---|
| Same NMC registration number or `googlePlaceId` | `1.0` (auto-merge) |
| Same E.164 phone | `+0.5` |
| Fuzzy name (`token_sort_ratio ≥ 88`) | `+0.3` |
| Within 100 m | `+0.2` |
| Same hospital and name ratio ≥ 92 | `+0.4` |

Ambiguous pairs go to the `ReviewQueue` instead of being auto-merged. Name normalisation handles `Dr.` prefixes, punctuation, Devanagari transliteration and clinic suffixes.

### Specialty resolution

Never trusted from a Google category alone. [`collector/enrich/specialty_resolver.py`](collector/enrich/specialty_resolver.py) ranks evidence by confidence:

`Degree (0.95)` → `Hospital department (0.85)` → `Website (0.75)` → `Clinic name (0.60)` → `Review inference (≤ 0.60)` → `Google category (0.30)`

An **MBBS-only** doctor is not labelled a specialist. Conflicts between evidence sources are flagged for review.

### Profile completeness

[`collector/quality/completeness.py`](collector/quality/completeness.py) scores 0–1 from **non-Google fields only**:

| Field | Weight |
|---|---:|
| Specialty | 0.15 |
| Qualifications | 0.15 |
| Verified identity (IMA / NMC / self-claimed) | 0.15 |
| Name | 0.10 |
| Clinic phone | 0.10 |
| Address + geo | 0.10 |
| OPD schedule | 0.10 |
| Website | 0.05 |
| Non-Google photo | 0.05 |
| Clinic / affiliation name | 0.05 |

### Review intelligence

[`collector/enrich/review_summarizer.py`](collector/enrich/review_summarizer.py) turns free-text reviews into structured, evidence-linked capabilities:

- Language detection (English / Hindi / Hinglish)
- Spam filtering: very short reviews, exact duplicates and same-day 5★ bursts are dropped
- **Taxonomy-only extraction.** Tags must come from the shared condition/procedure list.
- **Quote grounding.** A quote must fuzzy-match (≥ 0.90) the original review text, or it is rejected.
- Capability confidence: `min(1, mentions / 5) × (positive / mentions)`
- Care signals: *listens patiently · clear explanation · honest & minimal tests · hygienic clinic · long wait · good follow-up*
- SHA-256 result cache keyed by text and prompt version

> In the live product, public capability badges and ratings are built from **moderated in-app patient feedback** (see [Google Data Policy](#-google-data-policy)), which follows the same grounded, taxonomy-only rules.

### SearXNG: free, self-hosted search enrichment

SearXNG is a self-hosted open-source metasearch engine (`docker compose up -d`, bound to `127.0.0.1:8080`). The collector uses it to find each doctor's own clinic or hospital page at **no API cost**. Results from aggregator, social and forum domains (Practo, Justdial, Lybrate, 1mg, Apollo247, Facebook, LinkedIn, YouTube, Quora, research portals and more) are excluded. Matches require name + city agreement, and homonym conflicts are guarded against.

---

## 🗃️ Data Model

Declarative schema: [`supabase/schema.sql`](supabase/schema.sql)

```mermaid
erDiagram
    Doctor ||--o| DoctorPrivateContact : "isolated personal mobile"
    Doctor ||--o{ OpdSlot : has
    Doctor ||--o{ FieldEvidence : "provenance"
    Doctor ||--o{ DoctorImage : has
    Doctor ||--o{ Review : has
    Doctor ||--o{ PatientFeedback : "moderated"
    Doctor ||--o{ DoctorCapability : has
    DoctorCapability ||--o{ CapabilityEvidence : "backed by quotes"
    Doctor ||--o| DoctorScore : has
    Doctor ||--o{ Appointment : "booked with"
    Appointment ||--o{ HealthDocument : "attached"

    Doctor {
        text id PK
        text slug UK
        text fullName
        text city
        text locality
        text primarySpecialty
        float specialtyConfidence
        enum verificationStatus
        text imaNumber UK
        text googlePlaceId UK
        float profileCompleteness
        bool optedOut
        bool claimedByDoctor
    }
    FieldEvidence {
        text field
        text value
        text source
        text sourceUrl
        float confidence
    }
    PatientFeedback {
        int rating
        json conditionTags
        json careSignals
        text status "PENDING / APPROVED"
    }
    HealthDocument {
        text patientAccess "read_write"
        text doctorAccess "read_only"
        text storageProvider "google_drive / staged_db"
    }
```

**Verification statuses:** `IMA_VERIFIED` · `NMC_VERIFIED` · `HOSPITAL_LISTED` · `SELF_CLAIMED` · `GOOGLE_ONLY` · `UNVERIFIED`

**Operational tables:** `ReviewQueue` (human-in-the-loop), `OptOutRegistry` (SHA-256 hashes), `OtpChallenge` (hashed codes, 10-minute TTL, max 5 attempts), `PipelineRun`, `ApiUsage` (Google quota tracking), `CitySearchCache`.

**Staging flow:** the collector writes to a local SQLite file (`prisma/dev.db`, git-ignored), then [`collector/db_sync.py`](collector/db_sync.py) upserts it to Supabase. The sync is **non-destructive**, so live `SELF_CLAIMED` rows, `OptOutRegistry` and `ReviewQueue` entries survive.

---

## 🧾 Google Data Policy

> ⚠️ Have this reviewed by legal counsel, along with the [Google Maps Platform Terms](https://cloud.google.com/maps-platform/terms), before any public launch.

| | Rule |
|---|---|
| ✅ **Stored** | Only `googlePlaceId` (plus our own derived match-confidence flags) |
| ❌ **Never stored** | Google-provided names, addresses, phones, hours, ratings, review text, photos or coordinates |
| ⚡ **Live fetch** | [`src/lib/google-live.ts`](src/lib/google-live.ts) calls Place Details **on demand** with a strict `X-Goog-FieldMask`, an in-memory cache of ≤ 5 minutes, in-flight request coalescing and a 4 s timeout |
| 💰 **Cost guards** | `GOOGLE_DAILY_REQUEST_CAP` and `GOOGLE_MONTHLY_BUDGET_USD`, tracked in `ApiUsage` |
| 🪂 **Fallback** | If the live call is unavailable, the UI links to Google Maps by `place_id` or by an address query |
| 🔑 **Key hygiene** | Photos are streamed through the `/api/photo` proxy, so the server key never reaches the browser. Restrict keys by IP / referrer and set a billing alert |
| 🚫 **SerpAPI** | Optional adapter, **off by default**, not recommended for public launch; Google content is still never persisted |

Because ratings and review text can't be stored, FindUrDr builds its own trust signal through **moderated in-app patient feedback**. A patient picks conditions from the taxonomy, a 1–5 rating and care-signal chips, and may add a ≤ 300-character comment. Capability badges unlock only after **3 approved entries**.

---

## 🔐 Privacy, Safety & Trust

**Medical safety**
- Persistent disclaimer: FindUrDr helps with *specialty navigation and doctor discovery*. It is **not a diagnosis**.
- Emergency screening takes precedence over everything else (see [Clinical Triage](#-clinical-triage-engine)).
- Generated copy never uses "best", "top", "#1" or "guaranteed".

**Patient privacy**
- Symptom text is processed in memory to route a specialty. It is **not stored with a user identifier or logged**.
- Shortlists and comparisons live in the browser's `localStorage`.
- Health documents are accessible to the uploading patient (`read_write`) and **only** to the doctor of that specific appointment (`read_only`).

**Doctor rights (India DPDP Act-aware)**
- **Transparency:** each field's source and confidence are recorded.
- **Correction:** doctors can claim and edit their profile through IMA / registration number + phone OTP.
- **Erasure:** `/remove-my-profile` sets `optedOut = true` and stores SHA-256 hashes of registration number and phone in `OptOutRegistry`, so automated collectors never re-ingest them.
- **Personal mobile isolation:** IMA personal numbers live in `DoctorPrivateContact` and are never returned by any public API.

**Abuse resistance**
- Feedback: honeypot field, IP rate limit, device-hash cooldown, profanity / phone / email filter and a moderation queue.
- Search: per-IP rate limit on live web lookups and a 24-hour cooldown cache.
- Admin routes sit behind `ADMIN_REVIEW_PASSWORD`; the on-demand collector endpoint is disabled on Vercel.
- OTPs are stored hashed, expire in 10 minutes and lock after 5 attempts.

---

## 👥 Doctor & Patient Portals

| Page | Who | What it does |
|---|---|---|
| `/` | Patient | SSR directory, concern chips, 5-step guided triage, results, map and compare |
| `/search` | Patient | Direct doctor-name search (DB first, optional web fallback) |
| `/rankings` | Everyone | City leaderboards by specialty, locality and ranking category, with a sortable table view |
| `/doctors/[id]` | Patient | Full dossier: qualifications, clinic address, OPD, fee, evidence quotes, live Google details, feedback form |
| `/login` | Patient | Firebase sign-in / register |
| `/appointments` | Patient | Booked visits and the Health Document Vault |
| `/claim` | Doctor | OTP-verified self-claim; view booked patients' read-only documents |
| `/remove-my-profile` | Doctor | OTP-verified opt-out, or queue for admin review |
| `/admin/review` | Reviewer | Review queue and patient-comment moderation |
| `/privacy` · `/terms` | Everyone | Placeholder legal pages (pending counsel review) |

---

## 🔌 API Reference

| Method & Route | Purpose | Notes |
|---|---|---|
| `POST /api/recommend` | Triage + retrieve + rank + verify | Body is a `TriageInput`; returns `triage`, `doctors`, `llmMeta`, `disclaimer`, `lowDataWarning`, `urgentFallbackNotice` |
| `GET /api/doctors/search?q=&city=` | Doctor name search | DB first; web discovery is gated by `ENABLE_SEARCH_WEB_DISCOVERY`; IP rate-limited |
| `GET /api/doctors/[id]` | Doctor dossier | By id or slug |
| `GET /api/doctors/[id]/live?mode=card\|profile` | Live Google Place Details | Ephemeral; falls back to a Maps link |
| `GET /api/rankings?city=&specialty=&locality=&category=` | Leaderboards | `category` ∈ overall · expertise · trust · transparency · availability |
| `POST /api/feedback` | Anonymous patient feedback | Honeypot, rate limit, PII / profanity filter, moderation |
| `POST /api/claim` | Doctor self-claim | `action`: `send_otp` → `verify_and_claim` |
| `POST /api/opt-out` | Profile removal | `action`: `send_otp` · `verify_opt_out` · `request_review` |
| `GET·POST /api/appointments` | Patient bookings | Firebase ID token required |
| `POST /api/documents` | Upload a health document | Firebase ID token; stored in Drive or staged DB |
| `GET·PATCH·DELETE /api/documents/[id]` | View, edit or remove a document | Patient `read_write`; booked doctor `read_only` |
| `GET·POST /api/doctor-portal/appointments` | Doctor's booked visits and their documents | Signed doctor-session token |
| `GET·PATCH /api/admin/review` | Review queue + feedback moderation | `x-admin-password` header |
| `POST /api/collect` | Trigger collector locally | Admin only; disabled on Vercel |
| `GET /api/photo?name=&w=` | Google photo proxy | Validated resource name, width clamped to 100–1600 |
| `GET /api/health` | Health check | DB status, doctor count, feature flags |

---

## 📁 Project Structure

```text
findurdr/
├── src/
│   ├── app/                      # Next.js App Router pages + API routes
│   │   ├── page.tsx              #   landing + wizard + results
│   │   ├── search/ rankings/ doctors/[id]/ appointments/ claim/
│   │   ├── remove-my-profile/ login/ admin/review/ privacy/ terms/
│   │   └── api/                  #   recommend, doctors, rankings, feedback, claim, opt-out,
│   │                             #   appointments, documents, doctor-portal, admin, collect, photo, health
│   ├── components/               # QuestionWizard, DoctorCard, DoctorProfileDossier, CityMap,
│   │                             # CompareDrawer, BookVisitModal, AuthGate, FeedbackForm, ...
│   └── lib/
│       ├── clinical-triage.ts    # red flags + taxonomy routing + Gemini NLU
│       ├── ranking.ts            # 5-category scoring, gate, diversity, explanations
│       ├── llm-doctor-verifier.ts# grounded re-ranker
│       ├── google-live.ts        # compliant live Place Details
│       ├── supabase-db.ts        # PostgreSQL queries + DTO hydration
│       ├── doctor-display.ts     # address cleanup, Maps URL, honest fee display
│       ├── search-web-fallback.ts# pure-TypeScript name-search fallback
│       ├── otp.ts · auth-server.ts · document-storage.ts · appointments-db.ts
│       └── __tests__/            # Vitest suites (incl. 18 golden triage queries)
├── collector/                    # Python data pipeline
│   ├── pipeline.py               #   staged CLI orchestrator
│   ├── orchestration.py          #   checkpoints, PipelineRun, dead-letter, dry-run
│   ├── http_client.py            #   polite async HTTP client
│   ├── sources/                  #   ima_live, ima_import, hospital_roster, osm_*, searxng_search,
│   │                             #   smart_clinic_enrich, google_places, manual_import, nmc_register, optional/serpapi_maps
│   ├── resolve/                  #   normalize, dedupe, merge, geo_enrich, google_matcher, doctor_matcher
│   ├── enrich/                   #   specialty_resolver, review_summarizer, website_scraper, llm_extract
│   ├── quality/                  #   completeness, validators, review_queue, report
│   ├── config/                   #   sources.yaml, hospitals_kota.yaml
│   ├── db_init.py · db_sync.py · review_cli.py · healthcheck.py · alerts.py
│   └── tests/                    #   pytest suites
├── shared/taxonomy.json          # single taxonomy used by both Python and TypeScript
├── supabase/                     # schema.sql + TLS CA certificate
├── searxng/settings.yml          # SearXNG config  ·  docker-compose.yml
├── fixtures/golden_queries.json  # triage regression fixtures
├── reports/kota_data_quality.md  # generated data-quality report
├── docs/                         # privacy, IMA notes, deploy workflow, health-docs storage plan
├── .github/workflows/            # ci.yml, refresh.yml (weekly data refresh)
├── PLAN.md · DATA_PLAN.md · DESIGN.md · PRODUCT.md · product_plan.md · PROGRESS_LOG.md
└── vercel.json · next.config.ts · package.json
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js 22** and npm
- **Python 3.12+** (developed on 3.14)
- A **Supabase** project (free tier is fine)
- *(Optional)* Docker, for the self-hosted SearXNG
- *(Optional)* Gemini, Google Places, Firebase and Google Drive credentials. The core flow runs without them.

### 1. Clone and install

```bash
git clone https://github.com/dakshxndrm/findurdr.git
cd findurdr
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# then fill in at least SUPABASE_DATABASE_URL (see Configuration below)
```

### 3. Set up the Python collector

```bash
python -m venv collector/.venv
source collector/.venv/bin/activate        # Windows: .\collector\.venv\Scripts\Activate.ps1
pip install -r collector/requirements.txt
```

### 4. Create the database

1. Open the Supabase **SQL Editor** and run [`supabase/schema.sql`](supabase/schema.sql).
2. Initialise the local SQLite staging DB, then sync it to Supabase:

```bash
python -m collector.db_init
python -m collector.db_sync
```

### 5. Collect data *(optional; skip if your database is already populated)*

```bash
# Dry-run first: prints the plan and estimated API cost with no network calls
python -m collector.pipeline dry-run --city kota

# Import the team gold set
python -m collector.sources.manual_import --csv collector/templates/sample_kota_gold_set.csv --city Kota

# Run the staged pipeline and write the data-quality report
python -m collector.pipeline run --city kota --stages spine,searxng,quality,score,report

# Larger enrichment passes can be batched and resumed
python -m collector.pipeline run --city kota --stages clinic_enrich,geo_enrich,quality,score,report --batch-size 250 --resume

# Check progress
python -m collector.pipeline status --city kota

# Optional: free self-hosted search
docker compose up -d
```

Review uncertain records by hand:

```bash
python -m collector.review_cli list
python -m collector.review_cli approve <id> --note "Verified by call"
```

### 6. Run the web app

```bash
npm run dev
```

Open <http://localhost:3000>.

> On Windows PowerShell use `.\collector\.venv\Scripts\python.exe -m …` in place of `python -m …`.

---

## ⚙️ Configuration (Environment Variables)

Copy [`.env.example`](.env.example) to `.env`. **Only the database URL is required.**

| Variable | Required | Purpose |
|---|:---:|---|
| `SUPABASE_DATABASE_URL` (or `DATABASE_URL`) | ✅ | PostgreSQL connection string. On Vercel use the **Transaction Pooler** (port `6543`) |
| `BOT_CONTACT_EMAIL` | collector | Contact email placed in the crawler's user-agent |
| `ENABLE_SEARXNG` · `SEARXNG_URL` | – | Free metasearch enrichment (`http://127.0.0.1:8080`) |
| `ENABLE_IMA_LIVE` · `ENABLE_NMC` | – | Identity-spine switches (IMA on, NMC off by default) |
| `GEMINI_API_KEY` | – | Enables AI symptom NLU and grounded re-ranking |
| `GEMINI_TRIAGE_MODEL` · `LLM_RANKER_MODEL` · `LLM_FALLBACK_MODEL` | – | Defaults: `gemini-2.5-flash`, `gemini-2.5-flash`, `gemini-3-flash-preview` |
| `ENABLE_LLM_RANKER` | – | `false` forces deterministic ranking only |
| `GOOGLE_PLACES_API_KEY` | – | `place_id` matching, live Place Details, photo proxy |
| `GOOGLE_DAILY_REQUEST_CAP` · `GOOGLE_MONTHLY_BUDGET_USD` | – | Quota guards (defaults `200` / `20.0`) |
| `ENABLE_SERPAPI` · `SERPAPI_KEY` | – | Optional, **off** by default, not recommended for launch |
| `ENABLE_LIVE_REVIEW_INSIGHTS` | – | Optional live-only review insights; never persisted |
| `ENABLE_SEARCH_WEB_DISCOVERY` | – | `true` allows the web fallback in `/api/doctors/search` |
| `NEXT_PUBLIC_FIREBASE_*` | – | Firebase Web SDK config for patient login and booking |
| `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON` · `GOOGLE_DRIVE_FOLDER_ID` | – | Drive-backed Health Vault (falls back to staged DB) |
| `SMS_WEBHOOK_URL` | prod | OTP delivery for `/claim` and `/remove-my-profile` (dev shows a hint locally) |
| `ADMIN_REVIEW_PASSWORD` | prod | Protects `/admin/review` and `/api/collect` |
| `DOCTOR_SESSION_SECRET` | prod | Signs doctor-portal session tokens |
| `ALERT_WEBHOOK_URL` | – | Pipeline failure and quota-≥80% alerts |

> 🔒 `.env*` files are git-ignored. Never commit keys. Restrict the Google key by IP and referrer, and set a Google Cloud billing alert.

---

## ✅ Testing & CI/CD

```bash
# Web
npm test            # Vitest (incl. 18 golden triage queries, route and security tests)
npm run lint        # ESLint
npm run build       # Next.js production build

# Collector
python -m pytest collector/tests
pyright
```

| Workflow | Trigger | What it does |
|---|---|---|
| [`ci.yml`](.github/workflows/ci.yml) | PR / push to `main`, `develop` | `nextjs-checks` (npm ci → test → lint → build) and `python-checks` (pytest) |
| [`refresh.yml`](.github/workflows/refresh.yml) | Sundays 20:00 UTC + manual | Runs tests, initialises the schema, runs the Kota pipeline (`spine,match,quality,score,report`), evaluates alerts and uploads the data-quality report |

Tests never call external APIs unless a fetch implementation is injected, and every AI-dependent path has a tested deterministic fallback.

---

## ☁️ Deployment

| Branch | Purpose | Environment |
|---|---|---|
| `main` | Production (Kota) | Vercel Production, protected, PR-only, CI must pass |
| `develop` | Staging | Vercel Preview |
| `feat/*`, `fix/*` | Feature work | Automatic Vercel Preview URLs |

- `vercel.json` gives API routes a 45 s max duration. `next.config.ts` bundles the Supabase CA certificate and `shared/` into the serverless functions.
- GitHub rulesets are exportable from [`.github/rulesets/`](.github/rulesets/).
- The Python collector does **not** run on Vercel. Ingestion runs locally or in GitHub Actions.
- Full environment checklist, Supabase pooler notes and branch-protection steps: [`docs/GIT_AND_DEPLOY_WORKFLOW.md`](docs/GIT_AND_DEPLOY_WORKFLOW.md).

Live deployment: <https://findurdr.vercel.app>

---

## 📈 Current Data Snapshot & Known Limitations

Generated by the pipeline into [`reports/kota_data_quality.md`](reports/kota_data_quality.md) (Kota, 16 Dec 2026):

| Metric | Value |
|---|---|
| Doctors in database | **1,245** |
| `IMA_VERIFIED` | 1,230 (98.8%) |
| With qualifications | 256 (20.6%) |
| With public clinic phone | 265 (21.3%) |
| With non-Google OPD timings | 195 (15.7%) |
| With non-Google photo | 444 (35.7%) |
| Largest specialties | General Medicine (738), Gynecology & Obstetrics (93), Pediatrics (79), General Surgery (55), Ophthalmology (51), Orthopedics (45) |

**Being upfront about what's incomplete:**

- **Profile depth is still growing.** Verified identity is strong, but qualifications, phone numbers and OPD timings exist for only a minority of doctors. Doctor self-claims and gold-set phone verification are the intended way to close this gap.
- **No patient feedback yet.** The report shows zero feedback entries, so Expertise and Trust scores mostly run on cold-start rules. Early rankings are driven by verification, transparency and availability until feedback accumulates.
- **Specialty skew.** Many IMA records resolve to General Medicine until a degree or hospital department says otherwise.
- **Single launch city.** Kota is configured end to end. A reusable multi-city setup is on the roadmap.
- **Legal review pending.** `/terms`, `/privacy`, IMA data usage and Google Maps Platform terms need counsel review before a public launch.
- Helpline numbers (`108`, `112`, `14416`) should be re-verified periodically.

---

## 🗺️ Roadmap

- [ ] Multi-city expansion (`shared/cities.json`, `collector/add_city.py`, city switcher, multi-city refresh workflow)
- [ ] Manual verification calls to resolve the `needs_call` review queue
- [ ] Complete production secrets (admin password, doctor session secret, SMS webhook, Drive storage) and Firebase authorised domains
- [ ] Legal review of terms, privacy and data-source usage
- [ ] Phase 2 cloud storage for health documents ([`docs/HEALTH_DOCUMENTS_STORAGE_PLAN.md`](docs/HEALTH_DOCUMENTS_STORAGE_PLAN.md))
- [ ] Grow moderated patient feedback to unlock capability badges at scale

---

## 📚 Documentation Index

| Document | What's inside |
|---|---|
| [`PLAN.md`](PLAN.md) | Original architecture and implementation plan |
| [`DATA_PLAN.md`](DATA_PLAN.md) | Data-quality upgrade and recommendation-engine specification |
| [`product_plan.md`](product_plan.md) | End-to-end architecture and sequence diagrams |
| [`PRODUCT.md`](PRODUCT.md) | Users, purpose, positioning and principles |
| [`DESIGN.md`](DESIGN.md) | Design system: colours, typography, clinical-information principles |
| [`PROGRESS_LOG.md`](PROGRESS_LOG.md) | Detailed build history |
| [`docs/PRIVACY_NOTES.md`](docs/PRIVACY_NOTES.md) | DPDP-aware privacy practices |
| [`docs/IMA_NOTES.md`](docs/IMA_NOTES.md) · [`docs/IMA_PERMISSION_EMAIL.md`](docs/IMA_PERMISSION_EMAIL.md) | IMA Rajasthan source notes and permission template |
| [`docs/MANUAL_VERIFICATION.md`](docs/MANUAL_VERIFICATION.md) | How to verify doctors by phone and use the gold-set CSV |
| [`docs/HEALTH_DOCUMENTS_STORAGE_PLAN.md`](docs/HEALTH_DOCUMENTS_STORAGE_PLAN.md) | Health Vault storage design |
| [`docs/GIT_AND_DEPLOY_WORKFLOW.md`](docs/GIT_AND_DEPLOY_WORKFLOW.md) | Branching, rulesets and Vercel setup |

---

## ⚠️ Disclaimer

FindUrDr is a **doctor-discovery and specialty-navigation tool. It does not provide medical advice, diagnosis or treatment**, and a listing is not an endorsement or a guarantee of quality. Information is compiled from public sources and may be incomplete or out of date, so please confirm details with the clinic before visiting. **In an emergency, call 108 or 112 immediately.** For mental-health crisis support in India, call Tele-MANAS at **14416**.

---

<div align="center">

Built with care by **[Daksh](https://github.com/dakshxndrm)** · *Architect. Builder. Overthinker. Maker.*

</div>
