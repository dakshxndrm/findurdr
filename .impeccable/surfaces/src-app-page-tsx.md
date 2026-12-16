---
version: 2
slug: "src-app-page-tsx"
primary_target: "src/app/page.tsx"
related_targets:
  - "src/app/appointments/page.tsx"
  - "src/app/claim/page.tsx"
  - "src/app/rankings/page.tsx"
  - "src/app/search/page.tsx"
---

# Surface Brief: Home, Clinical Directory & Visit Booking (`/`)

- **Scope:** `src/app/page.tsx`, shared directory & navigation shell (`src/app/layout.tsx`, `src/components/Navbar.tsx`, `src/components/DoctorCard.tsx`, `src/components/HomeDirectoryClient.tsx`, `src/components/BookVisitModal.tsx`), `src/app/appointments/page.tsx`, `src/app/rankings/page.tsx`, `src/app/search/page.tsx`, `src/app/doctors/[id]/page.tsx`, `src/app/claim/page.tsx`, `src/app/remove-my-profile/page.tsx`, `src/app/admin/review/page.tsx`, `src/app/login/page.tsx`, `src/app/privacy/page.tsx`, `src/app/terms/page.tsx`
- **Mode:** Operate (User-requested replacement aesthetic + Appointment & Health Document system)
- **Audience:** Patients and families in Kota and Indian cities searching for trusted specialists, viewing clear clinic location + fees, booking appointments, and sharing medical records safely with their booked doctor.
- **Primary Job:** Search symptoms or doctors, see crystal-clear clinic sitting addresses (with direct Google Maps link) and consultation fees (exact fee or `N/A` + typical range), book an appointment (after Sign In / Register), and manage/upload health documents with patient read-write vs. doctor read-only access.
- **Constraints:** Preserve deterministic clinical red-flag alerts (`108` / `112`), zero data fabrication (explicit `N/A` + clearly labeled specialty fee range when fee unconfirmed; clean dynamic address normalization + always-working Google Maps link), DPDP compliance, and existing API contracts.

## Direction contract

- **THESIS:** Shift from austere beige/dark-green spreadsheet slips to a warm, approachable consumer healthcare platform (**Clinical Daylight & Cobalt**): crisp white elevated cards on soft cool daylight canvas (`#F8FAFC`), cobalt primary actions (`#1D4ED8`), emerald verified/open signals (`#059669`), clear 2x2 structured clinic metadata (Address + Google Maps link, Fee / Range, OPD Hours, Experience), zero empty boilerplate filler boxes, and integrated Visit Booking + Health Document Vault.
- **OWN-WORLD:** Frosted white header (`bg-white/95`) with redesigned cobalt-teal `FindUrDr.` emblem, soft daylight hero wash (`#EFF6FF -> #F8FAFC`), rounded white cards with delicate border-slate-200 + soft shadow (`0 4px 20px -4px rgba(15, 23, 42, 0.06)`), clinical cobalt buttons (`#1D4ED8`), emerald status indicators (`#059669`), amber verification seals (`#B45309` / `#FEF3C7`), and clinical red emergency bar (`#DC2626`).
- **STORY:** Within three seconds a visitor sees an approachable medical search bar with icon-backed specialty tiles, cleanly formatted Kota doctor cards showing exact sitting address + clickable Google Maps pin, checkup fee or `N/A` + typical range, and a clear `Book Visit` button that guides them through sign-in, slot selection, and secure health-document upload.
- **FIRST VIEWPORT:** White sticky navigation bar (`FindUrDr.`, `Find Doctor`, `My Visits`, `Search`, `Rankings`, `Doctor Portal`, `108 / 112`, `Sign In`), open sky-tinted hero search capsule + 1-tap specialty tiles, clean filter strip, and structured Kota specialist cards immediately visible without scrolling walls.
- **FORM:** Clean Clinical Daylight & Cobalt (user-directed replacement replacing `seed:a910774821cb1719` / overriding roll `seed:d38d58b303ef1628`), featuring tabular fee/score alignment, dynamic Google Maps address attachment, positive-only review/capability pills (never empty `"No reviews yet"` boxes), and integrated authenticated booking & document vault.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with screenshot verification at desktop and mobile, impeccable detect pass, finish review, DESIGN.md, and PROGRESS_LOG.md."
