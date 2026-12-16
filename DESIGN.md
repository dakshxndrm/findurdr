# FindUrDr. Design System (`DESIGN.md`)

**Aesthetic Direction:** Clean Clinical Daylight & Cobalt (`seed:a910774821cb1719` → user-directed replacement: Modern Healthcare Portal & Health Vault)
**Surface Scope:** `/`, `/appointments`, `/search`, `/rankings`, `/doctors/[id]`, `/claim`, `/login`, `/remove-my-profile`, `/admin/review`, `/privacy`, `/terms`

---

## 1. Color Tokens

| Token | Hex | Usage |
| :--- | :--- | :--- |
| `--background` | `#F8FAFC` | Cool cloud page canvas across directory and portal screens |
| `--surface` | `#FFFFFF` | Elevated clinic cards, search capsule, dialogs, and navigation bar |
| `--surface-muted` | `#F1F5F9` / `#F8FAFC` | Secondary info cells (clinic address & fee boxes) |
| `--foreground` | `#0F172A` | Primary headings, doctor names, tabular fees, and scores |
| `--text-secondary` | `#475569` | Street addresses, OPD hours, qualifications, and metadata |
| `--primary` | `#1D4ED8` | Primary Cobalt actions (`Find Doctors`, `Book Visit`, Google Maps badges, active tabs) |
| `--primary-hover` | `#1E40AF` | Interactive Cobalt hover/pressed state |
| `--primary-soft` | `#EFF6FF` | Soft sky wash inside hero banner, active tabs, and insight strips |
| `--verified` | `#059669` | `Open Now`, `NMC Verified`, appointment status, and patient vault badges |
| `--seal` | `#B45309` / `#FEF3C7` | `IMA Verified` badges and star ratings |
| `--emergency` | `#DC2626` / `#FEF2F2` | `108 / 112` clinical emergency actions and red-flag triage banner |

---

## 2. Typography & Logo

- **Display Font:** `Plus Jakarta Sans` (`--font-jakarta`) — warm, human consumer-healthcare headlines and doctor names (`font-extrabold`, `tracking-tight`).
- **Body & Clinical Data Font:** `Inter` (`--font-inter`) — crisp legibility for clinic addresses, schedules, and health document metadata, with `tabular-nums` on fees, phone numbers, dates, and scores.
- **Brand Mark (`FindUrDr.`):** Gradient Cobalt-to-Teal rounded pin aperture cross emblem (`src/components/FindUrDrLogo.tsx`) paired with two-tone **`FindUrDr.`** wordmark (`Find` slate-900, `Ur` cobalt `#1D4ED8`, `Dr` slate-900, `.` emerald `#059669`).

---

## 3. Clinical Information & Anti-Slop Principles

1. **Zero Boilerplate Filler:** Doctor cards no longer display repetitive negative boxes like `"No reviews yet"` or `"Fewer than 5 public reviews indexed..."`. Verified patient insights render only when actual capability mentions or patient quotes exist.
2. **Crystal-Clear Address & Direct Maps Pin (`src/lib/doctor-display.ts`):**
   - Clinic/hospital name paired with cleaned sitting address (automatically stripping scraped marketing copy while preserving real sectors, hospitals, landmarks, and pin codes).
   - Every doctor card and dossier attaches a dynamic **`Open in Google Maps ↗`** button using `place_id` when known or exact address/clinic query URL fallback.
3. **Honest Checkup Fees & Ranges (`formatConsultationFee`):**
   - Exact clinic fee displays verbatim (e.g., `₹500`) when verified.
   - When unavailable, displays explicit **`N/A`** alongside a clearly labeled local specialty estimate (e.g., `Est. ₹500–₹900 in Kota`).
4. **Visit Booking & Patient-Controlled Health Vault:**
   - Booking requires sign-in or registration (`AuthGate` / Firebase Auth) via `BookVisitModal` or `/appointments`.
   - Uploading patient gets `read_write` (view, edit, replace, delete); booked doctor gets strict `read_only` access in `/claim` (`DoctorPortalVisitsSection`).
   - Phase 1 storage supports Google Drive (with staged PostgreSQL fallback when Drive keys are unset); Phase 2 cloud server migration is specified in `docs/HEALTH_DOCUMENTS_STORAGE_PLAN.md`.
