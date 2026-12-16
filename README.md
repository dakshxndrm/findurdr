# FindUrDr — Verified Doctor Discovery & Review Intelligence

FindUrDr helps patients find suitable doctors in their city (starting with **Kota, Rajasthan**) through 5 clinical navigation questions, verified multi-source profiles, and review-extracted treatment capabilities backed by real patient excerpts.

---

## Tech Stack
- **Web App:** Next.js 15 (App Router) + TypeScript + Tailwind CSS v4 + Framer Motion + Leaflet
- **Database:** Supabase PostgreSQL (`pg` Pool in `src/lib/supabase-db.ts` + declarative `supabase/schema.sql`), staged from local SQLite (`prisma/dev.db`) during collector runs
- **Data Pipeline:** Python 3.14 (`collector/`) with Pydantic, `httpx`, `trafilatura`, `beautifulsoup4`, `rapidfuzz`, `phonenumbers`, `langdetect`, `psycopg`

---

## Data Sources & Terms Status

| Source | Adapter | Terms / Compliance Status | Required Env Key |
|---|---|---|---|
| **Doctor Self-Claim** | `/claim` + `POST /api/claim` | Direct consent from doctor; audited in `FieldEvidence` | `SMS_WEBHOOK_URL` required in production (dev OTP hint in local dev) |
| **IMA Rajasthan Roster** | `collector/sources/ima_live.py` & `ima_import.py` | Polite DataTables scrape (`>= 2s` delay, `robots.txt` checked) or CSV import; rejects clinics; personal mobiles isolated in `DoctorPrivateContact` | None |
| **SearXNG + MCP-SearXNG** *(Free Search)* | `collector/sources/searxng_search.py` + `tools/mcp-searxng` | Self-hosted open-source metasearch (`$0` API cost); excludes Practo/Justdial/Lybrate/1mg/Apollo247/Google | None (`SEARXNG_URL`) |
| **Team Gold Set** | `collector/sources/manual_import.py` | Direct phone/clinic verification (`confidence = 0.95`) | None |
| **NMC / State Register** *(Optional)* | `collector/sources/nmc_register.py` | Disabled by default (`ENABLE_NMC=false`); stops & queues on CAPTCHA | None |
| **Google Places API (New)** | `collector/sources/google_places.py` + `src/lib/google-live.ts` | Stores `googlePlaceId` ONLY; live Place Details fetched on demand with field masks, `<= 5 min` memory cache, and quota caps | `GOOGLE_PLACES_API_KEY` |
| **SerpAPI** *(Optional, OFF by default)* | `collector/sources/optional/serpapi_maps.py` | **Use at your own risk. Not recommended for a public launch.** (`ENABLE_SERPAPI=false` by default; Google content never persisted) | `SERPAPI_KEY` |

> **Explicitly Excluded:** Practo, Justdial, Lybrate, 1mg, Apollo247, and similar aggregators are **not** scraped per ToS compliance. Standalone clinics and hospitals are excluded from the doctor database.

---

## Google Data Policy *(Must be reviewed by user/lawyer before public launch)*

- **What is stored:** Only `googlePlaceId` (and our own derived verification/match flags) is persisted in the database.
- **What is NEVER stored:** Google-provided doctor/clinic names, addresses, phone numbers, opening hours, ratings, review text, photos, or coordinates from Google Places responses are **never persisted** to disk or database.
- **Live Request-Time Fetch:** `src/lib/google-live.ts` fetches Place Details by `googlePlaceId` on demand using strict field masks, an in-memory TTL cache (`<= 5 minutes`), daily request caps (`GOOGLE_DAILY_REQUEST_CAP`), and monthly budget caps (`GOOGLE_MONTHLY_BUDGET_USD`), falling back to a direct Google Maps `place_id` link if unavailable.
- **Google Maps Platform Terms:** Review the current [Google Maps Platform Terms of Service](https://cloud.google.com/maps-platform/terms) and our placeholder [`/terms`](/terms) and [`/privacy`](/privacy) pages with legal counsel before public launch.
- **Billing & Key Security:** Set a **budget alert in Google Cloud Billing**, restrict browser keys by HTTP referrer, restrict server `GOOGLE_PLACES_API_KEY` by IP / Places API only, and never expose the server key to the browser.
- **SerpAPI Policy:** SerpAPI is optional, disabled by default (`ENABLE_SERPAPI=false`). Use at your own risk. Not recommended for a public launch.
- **Doctors-Only & Privacy-Isolated:** Standalone clinics and hospitals are excluded from `Doctor`. Personal mobiles from IMA are isolated in `DoctorPrivateContact` and never returned by public APIs.
- **UI & Patient Workflows:** Clean Clinical Daylight & Cobalt design system (`DESIGN.md`), dynamic clinic/sitting addresses with `Open in Google Maps` links, honest fee display (exact fee or `N/A` + Kota specialty range), OPD visit booking (`/appointments`), and a patient-controlled Health Document Vault (`docs/HEALTH_DOCUMENTS_STORAGE_PLAN.md`: `read_write` for uploading patient, `read_only` for booked doctor via Google Drive ACL or PostgreSQL fallback).

---

## Quick Start (Local Seed + Supabase Postgres)

```powershell
# 1. Install JS dependencies
npm install

# 2. Setup Python collector environment & initialize local SQLite schema
python -m venv collector\.venv
.\collector\.venv\Scripts\python.exe -m pip install -r collector\requirements.txt
.\collector\.venv\Scripts\python.exe -m collector.db_init

# 3. Apply supabase/schema.sql in Supabase SQL Editor and run sync
.\collector\.venv\Scripts\python.exe -m collector.db_sync

# 4. Run the web app
npm run dev
```

Open `http://localhost:3000` (SSR directory + health concern chips + 5-step guide), `/search` (direct doctor search with DB-first + pure-TS web fallback), `/rankings` (multi-category leaderboards), `/appointments` (booked visits & health document vault), `/claim` (doctor self-claim & booked-patient document viewer), `/remove-my-profile` (opt-out), and `/admin/review` (review queue & feedback moderation UI).

---

## Connecting Supabase PostgreSQL (`db.isktgyohllybizagocai.supabase.co`)

1. Set `SUPABASE_DATABASE_URL` (or `DATABASE_URL`) in `.env` with your actual password (percent-encode any special characters), and keep `supabase/prod-ca-2021.crt` (or `SUPABASE_SSL_CA`) for verified TLS:
   ```env
   SUPABASE_DATABASE_URL="postgresql://postgres:YOUR_PASSWORD@db.isktgyohllybizagocai.supabase.co:5432/postgres?sslmode=require"
   ```
2. Run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor, then sync your local Kota data (preserves live `SELF_CLAIMED`, `OptOutRegistry`, and `ReviewQueue` rows):
   ```powershell
   .\collector\.venv\Scripts\python.exe -m collector.db_sync
   ```
3. *(If exposing `public` schema via Supabase Data API)* Enable Row Level Security (RLS) on all exposed tables in Supabase SQL Editor.

---

## Pipeline CLI Commands

```powershell
# Import Team Gold Set CSV
.\collector\.venv\Scripts\python.exe -m collector.sources.manual_import --csv collector\templates\sample_kota_gold_set.csv --city Kota

# Run staged pipeline & generate quality report
.\collector\.venv\Scripts\python.exe -m collector.pipeline run --city kota --stages spine,searxng,quality,score,report
.\collector\.venv\Scripts\python.exe -m collector.pipeline run --city kota --stages clinic_enrich,geo_enrich,quality,score,report --batch-size 250
.\collector\.venv\Scripts\python.exe -m collector.pipeline status --city kota

# Start free self-hosted SearXNG (WSL2 Ubuntu helper, or Docker Compose)
.\tools\start_searxng.ps1
# Or with Docker Desktop running: docker compose up -d
# MCP server built at tools/mcp-searxng/dist/cli.js (configured in .mcp.json)

# Human-in-the-loop ReviewQueue CLI
.\collector\.venv\Scripts\python.exe -m collector.review_cli list
.\collector\.venv\Scripts\python.exe -m collector.review_cli approve <id> --note "Verified by call"
```

---

## Running Tests & Build

```powershell
.\collector\.venv\Scripts\python.exe -m pytest collector\tests
.\collector\.venv\Scripts\pyright.exe
npm test
npm run lint
npm run build
```

---

## Deploying to Vercel & GitHub Workflow

- **Production Branch (`main`):** Auto-deploys Kota production to Vercel; protected by [CI Checks](.github/workflows/ci.yml).
- **Staging & Feature Branches (`develop`, `feat/*`):** Develop new features and future city expansions safely on feature branches with automatic Vercel Preview deployments before opening a PR into `main`.
- See [docs/GIT_AND_DEPLOY_WORKFLOW.md](docs/GIT_AND_DEPLOY_WORKFLOW.md) for the complete Vercel environment variable checklist, Supabase pooler instructions, and GitHub branch protection steps.
