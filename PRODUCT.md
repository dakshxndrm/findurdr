# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary:** Patients and families in Indian cities (starting with Kota, Rajasthan) who need help navigating to the right medical specialist and choosing a trustworthy doctor.
- **Secondary:** Doctors and clinic representatives claiming or updating their own profiles (`/claim`) or requesting profile removal (`/remove-my-profile`), plus internal reviewers managing the verification queue (`/admin/review`).

## Product Purpose

FindUrDr guides patients through 5 quick clinical navigation questions (accepting English and Hinglish symptom descriptions), identifies appropriate specialties while safely flagging emergencies, and surfaces verified doctor shortlists, leaderboards, and detailed dossiers backed by multi-source public data and real patient review excerpts.

## Positioning

Unlike commercial doctor directories or unverified star ratings, FindUrDr combines deterministic clinical triage and emergency red-flag screening with cross-verified multi-source provenance (IMA Rajasthan roster, hospital rosters, clinic websites, OpenStreetMap, self-hosted SearXNG enrichment, on-demand Google Places `place_id` details, and direct doctor claims) and moderated patient feedback—never fabricated facts or quotes.

## Operating Context

- **Core patient flows:** SSR directory with quick concern chips and 5-step clinical triage guide (`/`), direct doctor name search (`/search`), multi-category ranked shortlist (`Overall Match`, `Treatment Expertise`, `Patient Trust`, `Most Verified`, `Available Today`), interactive city map view, side-by-side comparison drawer, full doctor profile modal/dossier (`/doctors/[id]`) with dynamic sitting addresses, Google Maps links, honest fee ranges/`N/A`, and authenticated OPD visit booking + Health Document Vault (`/appointments`).
- **Supporting flows:** Doctor self-claim & booked-patient visit/document viewer (`/claim`), profile opt-out (`/remove-my-profile`), and human-in-the-loop review & feedback moderation queue (`/admin/review`).
- **Launch geography:** Kota, Rajasthan, India, architected to scale to additional cities.

## Capabilities and Constraints

- **Clinical safety:** Deterministic emergency red-flag screening takes precedence over routine matching and directs users in India to call `108` or `112` immediately. Persistent medical disclaimer states that FindUrDr provides doctor discovery and specialty navigation—not a medical diagnosis.
- **Data integrity & compliance:** Never fabricate doctor credentials, capabilities, or patient quotes. Every review-derived capability links to real supporting excerpts. Respects `robots.txt` and rate limits; explicitly excludes scraping Practo, Justdial, Lybrate, 1mg, and Apollo247.
- **Offline / zero-key resilience:** Core triage, taxonomy, and OpenStreetMap fallback operate without paid external API keys.

## Brand Commitments

- **Product name:** FindUrDr ("Verified Doctor Discovery & Review Intelligence").
- **Tone & trust:** Plain, reassuring, evidence-backed copy with visible source provenance and mandatory medical/emergency disclaimers.

## Evidence on Hand

- Product architecture and data rules: `PLAN.md`, `DATA_PLAN.md`, `README.md`, `CLAUDE.md`.
- Kota starter dataset, hospital roster templates, and review excerpts in `collector/` and `fixtures/`.
- Live application routes under `src/app/` and UI components under `src/components/`.

## Product Principles

1. **Clinical safety first:** Emergency red flags and medical disclaimers always surface clearly before routine results.
2. **Evidence over hype:** Every doctor profile, qualification, and extracted treatment capability is grounded in verifiable sources and real patient quotes.
3. **Guided clarity:** Reduce overwhelm for patients and families through a focused 5-step flow, clear ranking categories, and side-by-side comparison.
4. **Transparent provenance:** Show where data came from and allow doctors to claim or opt out of listings cleanly.
