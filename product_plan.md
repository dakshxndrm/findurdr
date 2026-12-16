# FindUrDr — End-to-End Product Architecture (`product_plan.md`)

This document illustrates how **FindUrDr** collects verified doctor data (`$0` API-cost spine + enrichment), stores it in **Supabase PostgreSQL**, serves discovery/ranking/appointments/health-document workflows in **Next.js 15**, and fetches live Google Place details only on demand without persisting Google content.

---

## 1. Full System Architecture Diagram

```mermaid
flowchart TB
    subgraph S1["1. HOW DATA IS COLLECTED (Python Collector - Doctors Only)"]
        direction TB
        IMA["IMA Rajasthan Live Scraper<br/>(collector/sources/ima_live.py - Primary Spine)"]
        ROSTER["Bulk Kota Hospital & Govt Lists<br/>(kota_roster_enrich.py, govt_list_enrich.py)"]
        OSM["OpenStreetMap & Geo Enrich<br/>(osm_enrich.py + geo_enrich.py Nominatim/Centroids)"]
        SEARX["Self-Hosted SearXNG ($0 API Cost)<br/>(searxng_search.py: searxng, searxng_deep, smart_clinic_enrich)"]
        GOLD["Team Gold Set CSV<br/>(manual_import.py - Confidence 0.95)"]
        GPID["Google place_id Matcher<br/>(google_matcher.py - Stores googlePlaceId ONLY)"]
        CLAIM["Doctor Self-Claim Portal<br/>(/claim with OTP)"]

        IMA --> NORM["Normalize, Dedupe & Merge<br/>(Devanagari, E.164 Phone, Personal Mobile Isolation)"]
        ROSTER --> NORM
        OSM --> NORM
        SEARX --> WEB["Public Website & Clinic Scraper<br/>(website_scraper.py: JSON-LD, OG, OPD Slots, Boilerplate Strip)"]
        WEB --> NORM
        GOLD --> NORM
        GPID --> NORM
        NORM --> SPEC["Specialty Resolver & Quality Gates<br/>(Completeness, DoctorScore, ReviewQueue)"]
    end

    subgraph S2["2. HOW DATA IS SAVED (Supabase PostgreSQL)"]
        direction TB
        SQLITE[("Local SQLite Staging<br/>(prisma/dev.db)")]
        SYNC["Non-Destructive Upsert Sync<br/>(collector/db_sync.py via psycopg)"]
        SUPA[("Supabase PostgreSQL<br/>db.isktgyohllybizagocai.supabase.co")]

        T_DOC["Doctor & DoctorPrivateContact<br/>(IMA_VERIFIED Profiles, googlePlaceId Only, Isolated Mobiles)"]
        T_EV["FieldEvidence, OpdSlot & DoctorImage<br/>(Provenance, Confidence, Non-Google Photos)"]
        T_FB["PatientFeedback, DoctorCapability & DoctorScore<br/>(Moderated Feedback >=3 Rule, Capability Evidence)"]
        T_VAULT["Appointment & HealthDocument<br/>(OPD Bookings, Drive/Staged Vault Metadata, RBAC)"]
        T_GOV["ReviewQueue, OptOutRegistry, OtpChallenge, PipelineRun, ApiUsage"]

        SPEC --> SQLITE
        SQLITE --> SYNC
        SYNC --> SUPA
        CLAIM --> SUPA

        SUPA --- T_DOC
        SUPA --- T_EV
        SUPA --- T_FB
        SUPA --- T_VAULT
        SUPA --- T_GOV
    end

    subgraph S3["3. HOW RESULTS & VISITS ARE SERVED (Next.js 15)"]
        direction TB
        AUTH["Firebase Auth + Server Verification<br/>(/login, AuthProvider, src/lib/auth-server.ts)"]
        HOME["SSR Directory + Concern Chips + 5-Step Guide (/)<br/>+ Direct Name Search (/search) & Leaderboards (/rankings)"]
        RF{"Deterministic Red-Flag Check<br/>(10 Critical Patterns)"}
        EMERG["Emergency Banner<br/>(Call 108 / 112 / 14416)"]
        TRIAGE["Clinical Hybrid Triage<br/>(shared/taxonomy.json + Optional Gemini NLU)"]
        API["API Routes (/api/recommend, /api/doctors/search,<br/>/api/doctors/[id]/live, /api/feedback, /api/appointments, /api/documents)"]
        GLIVE["Live Google Place Details (google-live.ts)<br/>(<=5m Cache, Quota Caps, Never Persisted)"]
        RANK["Verification Gate + 5-Category Ranking<br/>+ Dynamic Address / Maps Pin / Fee Range (doctor-display.ts)"]
        UI["Patient & Doctor UI<br/>- Clinic Cards & Dossiers (/doctors/[id])<br/>- Book Visit Modal & /appointments Health Vault<br/>- /claim Portal Visits (Doctor Read-Only Access)"]

        HOME --> RF
        RF -- "Emergency" --> EMERG
        RF -- "Safe" --> TRIAGE
        EMERG --> TRIAGE
        TRIAGE --> API
        SUPA --> API
        API --> GLIVE
        API --> RANK
        AUTH --> API
        RANK --> UI
        GLIVE --> UI
    end
```

---

## 2. Live Patient Request & Booking Flow (Sequence Diagram)

```mermaid
sequenceDiagram
    actor User as Patient (Browser)
    participant UI as Directory / Wizard / Dossier UI
    participant API as Next.js API (/api/recommend, /live, /appointments)
    participant Triage as clinical-triage.ts
    participant DB as Supabase PostgreSQL (supabase-db.ts)
    participant GLive as Google Places Live (google-live.ts)
    participant Vault as document-storage.ts (Drive / Staged DB)

    User->>UI: Searches Kota doctor or submits symptoms ("ghutne me dard")
    UI->>API: POST /api/recommend
    API->>Triage: runClinicalTriage(input)
    Triage-->>API: Emergency check (safe) + Specialty "orthopedics" + tag "knee_pain"
    API->>DB: queryDoctorsByCity("Kota") via pg Pool (never queries DoctorPrivateContact)
    DB-->>API: Hydrated Doctor DTOs (OpdSlots, Capabilities >=3 feedback, Images, Scores)
    API-->>UI: RankedDoctor[] + dynamic sitting address, Maps URL, fee or N/A + range
    opt User inspects live clinic hours/rating
        UI->>API: GET /api/doctors/[id]/live
        API->>GLive: Fetch Place Details by googlePlaceId (<=5m TTL cache, quota-capped)
        GLive-->>UI: Ephemeral clinic phone/hours/rating ("Google Maps - Fetched just now")
    end
    opt Signed-in patient books OPD visit & uploads records
        User->>API: POST /api/appointments (Firebase ID token)
        API->>DB: Insert Appointment row
        User->>API: POST /api/documents (lab report / scan)
        API->>Vault: Upload to Google Drive (patient=writer, doctor=reader) or staged_db
        Vault-->>DB: Persist HealthDocument metadata + RBAC permissions
    end
```

---

## 3. Source Priority & Storage Mapping

| Data Field | Priority Order (Highest Wins) | Saved Table(s) | Displayed Where in UI |
|---|---|---|---|
| **Identity & Degrees** | Self-Claim (`/claim`) > IMA Rajasthan (`IMA_VERIFIED`) > Hospital Roster > Team Gold CSV > Clinic Website | `Doctor`, `FieldEvidence` | Doctor Card header, Verification badge, `/doctors/[id]` |
| **Personal Mobile** | IMA Rajasthan / Self-Claim (internal verification only) | `DoctorPrivateContact` | **Never exposed** in public APIs or UI |
| **Primary Specialty** | Degree (`0.95`) > Hospital Dept (`0.85`) > Website (`0.75`) > Clinic Name (`0.60`) > Feedback/Reviews (`<=0.60`) | `Doctor`, `FieldEvidence` | Specialty badge, Triage filter, `/rankings` filter |
| **Sitting Address, Geo & Maps** | Verified clinic/doctor address (`smart_clinic_enrich`, `geo_enrich`, OSM) + dynamic Google Maps link (`place_id` or address query) | `Doctor`, `FieldEvidence` | Dynamic location row + `Open in Google Maps` pin + Leaflet `CityMap` |
| **OPD Timings & Fee** | Self-Claim > Gold CSV > Hospital Roster > Website/Clinic Scrape (fallback displays `N/A` + local specialty fee estimate) | `OpdSlot`, `Doctor.openingHoursJson`, `Doctor.consultationFee` | `Open` status, OPD schedule grid, Consultation Fee box |
| **Patient Feedback & Capabilities** | Moderated in-app `PatientFeedback` (`>= 3` approved entries required before public capability badges appear) | `PatientFeedback`, `DoctorCapability`, `CapabilityEvidence` | Capability pills & verified patient themes |
| **Appointments & Health Docs** | Authenticated patient (`read_write`) + booked doctor (`read_only`) | `Appointment`, `HealthDocument` | `BookVisitModal`, `/appointments`, `/claim` Doctor Portal |
| **Opt-Out / Removal** | Doctor request via `/remove-my-profile` | `OptOutRegistry` (SHA-256), `Doctor.optedOut` | Excluded from all public queries & future collector runs |
